package com.chat.websocket.service;

import com.chat.websocket.model.VideoSignalEvent;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;

// FIXED FILE — VideoQueueService.java
//
// FIX-6 (nextUser double-disconnect bug):
//   The old nextUser() called joinQueue(userId) at the end.
//   joinQueue() always starts with disconnectUser(userId).
//   disconnectUser() sends LEAVE_QUEUE to the partner AND puts the
//   partner back into the queue — but nextUser() had ALREADY done both of
//   those things two lines earlier.  The net result was:
//     - Partner received TWO LEAVE_QUEUE signals
//     - Partner was added to waitingQueue TWICE
//     - On the next match the duplicate entry caused ghost pairings
//   Fix: nextUser() now puts the user directly into the queue and calls
//   broadcastQueueSize() instead of delegating to joinQueue().

@Service
public class VideoQueueService {

    // Thread-safe FIFO queue of waiting userIds
    private final Queue<String> waitingQueue = new ConcurrentLinkedQueue<>();

    // Active pairs: userId → partnerId (both directions stored)
    private final Map<String, String> activePairs = new ConcurrentHashMap<>();

    // FIX-7: short-term memory of "who did I just talk to" so two users alone
    // in the queue don't get instantly re-paired after every Next. Cleared
    // when a third user appears (since you'd then get matched with the new one)
    // or after PARTNER_COOLDOWN_MS to avoid stale entries.
    private final Map<String, String> lastPartner = new ConcurrentHashMap<>();
    private static final long PARTNER_COOLDOWN_MS = 5_000L;
    private final Map<String, Long> lastPartnerAt = new ConcurrentHashMap<>();

    private final SimpMessagingTemplate broker;

    public VideoQueueService(SimpMessagingTemplate broker) {
        this.broker = broker;
    }

    /**
     * User joins the waiting queue.
     * If someone else is already waiting AND it's not the same person they
     * just talked to, match them immediately. Otherwise wait.
     */
    public synchronized void joinQueue(String userId) {
        // Remove from any existing pair first (safe no-op if not in one)
        disconnectUser(userId);

        // Try to find someone in the queue who is NOT this user's last partner.
        String partner = pollEligiblePartner(userId);

        if (partner != null) {
            pair(userId, partner);
        } else {
            // No one eligible — add to queue (avoid duplicates)
            if (!waitingQueue.contains(userId)) {
                waitingQueue.add(userId);
            }
        }
        broadcastQueueSize();
    }

    /**
     * User clicked "Next" — end current call, put BOTH back in queue.
     *
     * FIX-7: previously this re-paired the same two users immediately whenever
     * there were only two users online — pressing Next did nothing. Now we
     * record them as each other's lastPartner, so tryMatch() will skip the
     * pair and they'll wait for a new third user.
     */
    public synchronized void nextUser(String userId) {
        String partner = activePairs.remove(userId);

        if (partner != null) {
            activePairs.remove(partner);
            // Remember the pairing so we don't immediately re-match them
            recordLastPartner(userId, partner);
            // Tell partner the call ended
            sendSignal(partner, VideoSignalEvent.Type.LEAVE_QUEUE, userId, null, null);
            // Partner goes back to the queue exactly once
            if (!waitingQueue.contains(partner)) {
                waitingQueue.add(partner);
            }
        }

        // Re-add the "Next" user to the queue
        waitingQueue.remove(userId);
        waitingQueue.add(userId);

        // Try to find a different partner for the "Next" user
        tryMatch();

        broadcastQueueSize();
    }

    /**
     * User disconnected entirely (tab closed, network drop, or "End call").
     */
    public synchronized void disconnectUser(String userId) {
        waitingQueue.remove(userId);
        String partner = activePairs.remove(userId);
        if (partner != null) {
            activePairs.remove(partner);
            recordLastPartner(userId, partner);
            sendSignal(partner, VideoSignalEvent.Type.LEAVE_QUEUE, userId, null, null);
            if (!waitingQueue.contains(partner)) {
                waitingQueue.add(partner);
            }
        }
        broadcastQueueSize();
    }

    /**
     * Without this, two people who are alone in the queue wait forever once the
     * short partner cooldown has blocked their first attempt.
     */
    @Scheduled(fixedDelay = 3_000)
    public synchronized void retryMatching() {
        if (waitingQueue.size() < 2) return;
        tryMatch();
        broadcastQueueSize();
    }

    /** Relay WebRTC signal (offer/answer/ICE) to the target user */
    public void relaySignal(VideoSignalEvent event) {
        broker.convertAndSend(
            "/topic/video/" + event.getToUserId(),
            event
        );
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    /**
     * FIX-7: find a waiting user that this requester is allowed to match with.
     * Skip the requester's most recent partner if the cooldown hasn't expired.
     * Returns null if the only waiting users are all on cooldown.
     */
    private String pollEligiblePartner(String requester) {
        if (waitingQueue.isEmpty()) return null;

        List<String> skipped = new ArrayList<>();
        String chosen = null;
        while (!waitingQueue.isEmpty()) {
            String candidate = waitingQueue.poll();
            if (candidate.equals(requester)) {
                // shouldn't happen normally, but guard against self-pairing
                continue;
            }
            if (isOnCooldown(requester, candidate)) {
                skipped.add(candidate);
                continue;
            }
            chosen = candidate;
            break;
        }
        // Put back anyone we skipped, preserving order
        for (String s : skipped) {
            waitingQueue.add(s);
        }
        return chosen;
    }

    private void pair(String a, String b) {
        activePairs.put(a, b);
        activePairs.put(b, a);
        sendToUser(a, VideoSignalEvent.Type.MATCH, b);
        sendToUser(b, VideoSignalEvent.Type.MATCH, a);
    }

    private void recordLastPartner(String a, String b) {
        long now = System.currentTimeMillis();
        lastPartner.put(a, b);
        lastPartner.put(b, a);
        lastPartnerAt.put(a, now);
        lastPartnerAt.put(b, now);
    }

    private boolean isOnCooldown(String a, String b) {
        if (!b.equals(lastPartner.get(a))) return false;
        Long at = lastPartnerAt.get(a);
        if (at == null) return false;
        long age = System.currentTimeMillis() - at;
        if (age > PARTNER_COOLDOWN_MS) {
            lastPartner.remove(a);
            lastPartnerAt.remove(a);
            return false;
        }
        return true;
    }

    /**
     * If two or more users are waiting, pair the first eligible pair.
     * Called after nextUser() adds both back to the queue.
     */
    private void tryMatch() {
        if (waitingQueue.size() < 2) return;

        // Snapshot and clear; we'll re-queue anyone we couldn't pair.
        List<String> snapshot = new ArrayList<>(waitingQueue);
        waitingQueue.clear();

        List<String> leftovers = new ArrayList<>();
        while (snapshot.size() >= 2) {
            String a = snapshot.remove(0);
            // Find first eligible partner for 'a'
            String b = null;
            for (Iterator<String> it = snapshot.iterator(); it.hasNext();) {
                String candidate = it.next();
                if (!isOnCooldown(a, candidate)) {
                    b = candidate;
                    it.remove();
                    break;
                }
            }
            if (b != null) {
                pair(a, b);
            } else {
                leftovers.add(a);
            }
        }
        leftovers.addAll(snapshot);
        waitingQueue.addAll(leftovers);
    }

    private void sendToUser(String toUserId, VideoSignalEvent.Type type, String fromUserId) {
        sendSignal(toUserId, type, fromUserId, null, null);
    }

    private void sendSignal(String toUserId, VideoSignalEvent.Type type,
                            String fromUserId, String roomId, String sdp) {
        VideoSignalEvent event = new VideoSignalEvent();
        event.setType(type);
        event.setFromUserId(fromUserId);
        event.setToUserId(toUserId);
        event.setRoomId(roomId);
        event.setSdp(sdp);
        broker.convertAndSend("/topic/video/" + toUserId, event);
    }

    private void broadcastQueueSize() {
        VideoSignalEvent update = new VideoSignalEvent();
        update.setType(VideoSignalEvent.Type.QUEUE_UPDATE);
        update.setQueueSize(waitingQueue.size());
        broker.convertAndSend("/topic/video/queue", update);
    }

    public int getQueueSize() { return waitingQueue.size(); }

    /**
     * FIX-3: server-restart recovery.
     *
     * waitingQueue and activePairs live only in memory. When the backend
     * restarts, every client that was mid-call still thinks it is paired,
     * but the server has no record of the pairing — so OFFER/ANSWER/ICE
     * frames get relayed to a partner the server no longer tracks, and the
     * call silently dies in the "connecting" state.
     *
     * On startup we broadcast a SERVER_RESET signal on the shared queue topic.
     * The Angular VideoCallComponent listens for it: any client currently in
     * a call tears down its peer connection and re-joins the queue, so state
     * is rebuilt cleanly instead of hanging forever.
     */
    @EventListener(ApplicationReadyEvent.class)
    public void onServerStart() {
        waitingQueue.clear();
        activePairs.clear();
        VideoSignalEvent reset = new VideoSignalEvent();
        reset.setType(VideoSignalEvent.Type.SERVER_RESET);
        reset.setQueueSize(0);
        broker.convertAndSend("/topic/video/queue", reset);
        System.out.println(">>> VideoQueueService: broadcast SERVER_RESET on startup");
    }
}