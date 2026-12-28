package com.chat.websocket.service;

import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;
import org.springframework.web.socket.messaging.SessionSubscribeEvent;
import org.springframework.web.socket.messaging.SessionUnsubscribeEvent;

import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class PresenceEventListener {

    private final PresenceService presenceService;
    private final VideoQueueService videoQueueService;

//    public PresenceEventListener(PresenceService presenceService) {
//        this.presenceService = presenceService;
//    }
    public PresenceEventListener(PresenceService presenceService, VideoQueueService videoQueueService) {
		this.presenceService = presenceService;
		this.videoQueueService = videoQueueService;
	}
    // Open sessions, and which room each room subscription belongs to
    private final Set<String> liveSessions = ConcurrentHashMap.newKeySet();
    private final Map<String, String> roomSubscriptions = new ConcurrentHashMap<>();

    /**
     * Fires when Angular client sends SUBSCRIBE frame.
     * Writes a UserSession document to MongoDB and broadcasts online list.
     */
    @EventListener
    public void onSubscribe(SessionSubscribeEvent event) {
        StompHeaderAccessor headers = StompHeaderAccessor.wrap(event.getMessage());
        String destination = headers.getDestination();
        String sessionId   = headers.getSessionId();

        // FIX-1: identify the user from the STOMP CONNECT header sent by Angular.
        // Spring Security is not enabled, so headers.getUser() is always null and
        // the old code fell back to the random sessionId — the online list then
        // showed session IDs instead of real user IDs.
        String userId = resolveUserId(headers, sessionId);

        // Only react to room topic subscriptions, not typing/presence channels.
        // Private video-call rooms ("video-...") have no online list.
        if (destination != null
                && destination.startsWith("/topic/room/")
                && !destination.startsWith("/topic/room/video-")
                && !destination.endsWith("/typing")
                && !destination.endsWith("/presence")) {

            String roomId = extractRoomId(destination);
            if (roomId != null) {
                liveSessions.add(sessionId);
                roomSubscriptions.put(sessionId + "|" + headers.getSubscriptionId(), roomId);
                presenceService.userJoined(roomId, userId, sessionId);
            }
        }
    }

    /** Leaving a room keeps the socket open, so update the online list here. */
    @EventListener
    public void onUnsubscribe(SessionUnsubscribeEvent event) {
        StompHeaderAccessor headers = StompHeaderAccessor.wrap(event.getMessage());
        String sessionId = headers.getSessionId();
        String roomId = roomSubscriptions.remove(sessionId + "|" + headers.getSubscriptionId());
        if (roomId != null) {
            presenceService.userLeft(roomId, resolveUserId(headers, sessionId));
        }
    }

    /** Keep connected users from expiring out of the online list. */
    @Scheduled(fixedDelay = 10_000)
    public void keepSessionsAlive() {
        presenceService.refreshSessions(liveSessions);
    }

    /**
     * FIX-1: resolve the userId for a STOMP frame.
     * Priority: Principal (if Spring Security ever added) → CONNECT header
     * "userId" attribute carried in the session → native header → sessionId.
     */
    private String resolveUserId(StompHeaderAccessor headers, String sessionId) {
        if (headers.getUser() != null && headers.getUser().getName() != null) {
            return headers.getUser().getName();
        }
        // The userId set at CONNECT time is stored in the session attributes.
        Object attr = headers.getSessionAttributes() != null
                ? headers.getSessionAttributes().get("userId")
                : null;
        if (attr instanceof String s && !s.isEmpty()) {
            return s;
        }
        // Fallback: native header on this very frame
        String native_ = headers.getFirstNativeHeader("userId");
        if (native_ != null && !native_.isEmpty()) {
            return native_;
        }
        return sessionId;
    }

    /**
     * Fires on WebSocket close — tab closed, network drop, explicit disconnect.
     * Removes this connection's UserSession and leaves the video queue.
     * If it is missed, the TTL index removes the session once refreshing stops.
     */
    @EventListener
    public void onDisconnect(SessionDisconnectEvent event) {
        StompHeaderAccessor headers = StompHeaderAccessor.wrap(event.getMessage());
        String sessionId = headers.getSessionId();
        // FIX-1: resolve the real userId the same way as onSubscribe
        String userId = resolveUserId(headers, sessionId);

        liveSessions.remove(sessionId);
        roomSubscriptions.keySet().removeIf(key -> key.startsWith(sessionId + "|"));

        presenceService.sessionClosed(sessionId);
        videoQueueService.disconnectUser(userId);
    }

    // Extract roomId from /topic/room/{roomId} or /topic/room/{roomId}/messages
    private String extractRoomId(String destination) {
        String[] parts = destination.split("/");
        // ["", "topic", "room", "general"]
        if (parts.length >= 4) return parts[3];
        return null;
    }
}