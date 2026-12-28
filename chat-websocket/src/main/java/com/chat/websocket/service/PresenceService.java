package com.chat.websocket.service;

import com.chat.websocket.model.PresenceEvent;
import com.chat.websocket.model.TypingEvent;
import com.chat.websocket.model.UserSession;
import com.chat.websocket.repository.TypingEventRepository;
import com.chat.websocket.repository.UserSessionRepository;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class PresenceService {

    private final UserSessionRepository  sessionRepo;
    private final TypingEventRepository  typingRepo;
    private final SimpMessagingTemplate  broker;

    public PresenceService(UserSessionRepository sessionRepo,
                           TypingEventRepository typingRepo,
                           SimpMessagingTemplate broker) {
        this.sessionRepo = sessionRepo;
        this.typingRepo  = typingRepo;
        this.broker      = broker;
    }

    // ── Online presence ───────────────────────────────────────────────────────

    public void userJoined(String roomId, String userId, String sessionId) {
        // Replace any older entry so it carries the current session id
        sessionRepo.deleteByRoomIdAndUserId(roomId, userId);
        sessionRepo.save(new UserSession(sessionId, userId, roomId));
        broadcastOnlineList(roomId);
    }

    public void userLeft(String roomId, String userId) {
        sessionRepo.deleteByRoomIdAndUserId(roomId, userId);
        broadcastOnlineList(roomId);
    }

    public void sessionClosed(String sessionId) {
        sessionRepo.findById(sessionId).ifPresent(session -> {
            sessionRepo.deleteById(sessionId);
            broadcastOnlineList(session.getRoomId());
        });
    }

    public void refreshSessions(Set<String> sessionIds) {
        if (sessionIds.isEmpty()) return;
        sessionRepo.findAllById(sessionIds).forEach(session -> {
            session.refresh();
            sessionRepo.save(session);
        });
    }

    public void broadcastOnlineList(String roomId) {
        List<UserSession> sessions = sessionRepo.findByRoomId(roomId);
        Set<String> userIds = sessions.stream()
            .map(UserSession::getUserId)
            .collect(Collectors.toSet());

        broker.convertAndSend(
            "/topic/room/" + roomId + "/presence",
            PresenceEvent.onlineList(roomId, userIds)
        );
    }

    // ── Typing indicators ─────────────────────────────────────────────────────

    public void userTyping(String roomId, String userId) {
        System.out.println(">>> userTyping called — room: " + roomId + ", user: " + userId);

        Optional<TypingEvent> existing = typingRepo.findByRoomIdAndUserId(roomId, userId);
        if (existing.isPresent()) {
            TypingEvent event = existing.get();
            event.refresh();
            typingRepo.save(event);
            System.out.println(">>> Updated existing TypingEvent");
        } else {
            typingRepo.save(new TypingEvent(roomId, userId));
            System.out.println(">>> Saved new TypingEvent");
        }

        broadcastTypingList(roomId);
    }

    public void userSentMessage(String roomId, String userId) {
        typingRepo.deleteByRoomIdAndUserId(roomId, userId);
        broadcastTypingList(roomId);
    }

    private void broadcastTypingList(String roomId) {
        List<TypingEvent> typers = typingRepo.findByRoomId(roomId);
        System.out.println(">>> Broadcasting typing list, count: " + typers.size());

        List<String> userIds = typers.stream()
            .map(TypingEvent::getUserId)
            .collect(Collectors.toList());

        broker.convertAndSend(
            "/topic/room/" + roomId + "/typing",
            PresenceEvent.typingList(roomId, userIds)
        );
    }

    // ── Utility ───────────────────────────────────────────────────────────────

    public Set<String> getOnlineUsers(String roomId) {
        return sessionRepo.findByRoomId(roomId).stream()
            .map(UserSession::getUserId)
            .collect(Collectors.toSet());
    }

    public Set<String> getAllRooms() {
        return sessionRepo.findAll().stream()
            .map(UserSession::getRoomId)
            .collect(Collectors.toSet());
    }
}