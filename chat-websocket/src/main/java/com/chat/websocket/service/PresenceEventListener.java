package com.chat.websocket.service;

import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;
import org.springframework.web.socket.messaging.SessionSubscribeEvent;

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

        // Only react to room topic subscriptions, not typing/presence channels
        if (destination != null
                && destination.contains("/topic/room/")
                && !destination.contains("/typing")
                && !destination.contains("/presence")) {

            String roomId = extractRoomId(destination);
            if (roomId != null) {
                presenceService.userJoined(roomId, userId, sessionId);
            }
        }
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
     * Deletes all UserSession documents for this user from MongoDB.
     * Even if this fires late or is missed, the TTL index cleans up within 30s.
     */
    @EventListener
    public void onDisconnect(SessionDisconnectEvent event) {
        StompHeaderAccessor headers = StompHeaderAccessor.wrap(event.getMessage());
        // FIX-1: resolve the real userId the same way as onSubscribe so the
        // correct UserSession documents get deleted.
        String userId = resolveUserId(headers, headers.getSessionId());

        presenceService.userDisconnected(userId);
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