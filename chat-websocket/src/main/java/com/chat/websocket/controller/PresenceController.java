package com.chat.websocket.controller;

import com.chat.websocket.model.PresenceEvent;
import com.chat.websocket.service.PresenceService;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Set;

@Controller
public class PresenceController {

    private final PresenceService presenceService;

    public PresenceController(PresenceService presenceService) {
        this.presenceService = presenceService;
    }

    /**
     * Receives SEND /app/typing from Angular (debounced 400ms).
     * Upserts TypingEvent in MongoDB, then broadcasts updated typer list.
     */
    @MessageMapping("/typing")
    public void handleTyping(@Payload PresenceEvent event,
                             SimpMessageHeaderAccessor headers) {
        System.out.println(">>> Received TYPING event: " + event);
        // Use the userId sent FROM Angular — not the session ID
        String userId = event.getUserId();

        // Fallback to sessionId only if Angular didn't send userId
        if (userId == null || userId.isEmpty()) {
            userId = headers.getSessionId();
        }

        System.out.println(">>> TYPING received — room: " + event.getRoomId() + ", user: " + userId);
        presenceService.userTyping(event.getRoomId(), userId);
    }

    // ── REST endpoint — useful for page load / reconnect ─────────────────────

    @RestController
    @RequestMapping("/api/rooms")
    class OnlineUsersController {

        /**
         * GET /api/rooms/{roomId}/online
         * Returns current online users from MongoDB user_sessions collection.
         * Use on component init to populate the online list before WebSocket arrives.
         */
        @GetMapping("/{roomId}/online")
        public Set<String> getOnlineUsers(@PathVariable String roomId) {
            return presenceService.getOnlineUsers(roomId);
        }
    }
}
