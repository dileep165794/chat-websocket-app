package com.chat.websocket.controller;

import com.chat.websocket.model.ChatMessage;
import com.chat.websocket.model.MessageType;
import com.chat.websocket.repository.ChatMessageRepository;
import com.chat.websocket.service.PresenceService;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.List;

// FIXED FILE — ChatController.java
//
// FIX-K: video-call chat is now EPHEMERAL.
//   Previously every message hit repo.save() before broadcasting, so the
//   1-on-1 chat between random strangers in a video call was persisted to
//   MongoDB forever. Now: messages whose roomId starts with the VIDEO_ROOM_
//   PREFIX ("video-") are broadcast to the two peers but NOT saved, and they
//   do not update presence/last-seen state. Regular chat rooms are unchanged.

@Controller
public class ChatController {

    // FIX-K: rooms with this prefix are ephemeral (video-call private chats).
    // Must match buildPrivateRoomId() in the Angular ChatService.
    private static final String VIDEO_ROOM_PREFIX = "video-";

    private final ChatMessageRepository repo;
    private final SimpMessagingTemplate broker;
    private final PresenceService       presenceService;

    public ChatController(ChatMessageRepository repo,
                          SimpMessagingTemplate broker,
                          PresenceService presenceService) {
        this.repo            = repo;
        this.broker          = broker;
        this.presenceService = presenceService;
    }

    @MessageMapping("/chat.send")
    public void handleMessage(@Payload ChatMessage message,
                              SimpMessageHeaderAccessor headers) {
        message.setTimestamp(Instant.now());
        message.setId(null);   // never let a client overwrite a stored message

        // Use senderId from Angular payload if present
        if (message.getSenderId() == null || message.getSenderId().isEmpty()) {
            message.setSenderId(headers.getSessionId());
        }

        String roomId = message.getRoomId();

        // FIX-K: ephemeral path for video-call private chats
        if (roomId != null && roomId.startsWith(VIDEO_ROOM_PREFIX)) {
            // Broadcast only — no DB save, no presence update.
            // The two peers see the message live; nothing is persisted.
            broker.convertAndSend("/topic/room/" + roomId, message);
            return;
        }

        // Normal chat rooms — persist as before
        ChatMessage saved = repo.save(message);
        presenceService.userSentMessage(saved.getRoomId(), saved.getSenderId());
        // The newcomer is subscribed by now, so send them the online list
        if (saved.getMessageType() == MessageType.JOIN) {
            presenceService.broadcastOnlineList(saved.getRoomId());
        }
        broker.convertAndSend("/topic/room/" + saved.getRoomId(), saved);
    }

    // ── FIX-2: read receipts ──────────────────────────────────────────────────

    /**
     * FIX-2: client SENDs /app/chat.read with { roomId, userId } when the user
     * opens or focuses a room. Every message in that room not yet read by the
     * user gets the userId appended to its readBy array, and a READ_RECEIPT
     * event is broadcast so other clients can update their double-tick UI.
     *
     * Previously the readBy field and countByRoomIdAndReadByNotContaining()
     * existed but nothing ever wrote to readBy — so unread counts were always
     * stale.
     */
    @MessageMapping("/chat.read")
    public void markRoomAsRead(@Payload ChatMessage payload,
                               SimpMessageHeaderAccessor headers) {
        String roomId = payload.getRoomId();
        String userId = payload.getSenderId();
        if (userId == null || userId.isEmpty()) {
            userId = headers.getSessionId();
        }
        if (roomId == null || roomId.startsWith(VIDEO_ROOM_PREFIX)) {
            return; // video rooms are ephemeral — nothing to mark
        }

        // Never mark your own messages — only messages from others
        String reader = userId;
        List<ChatMessage> unread = repo.findByRoomIdAndReadByNotContaining(roomId, reader)
            .stream()
            .filter(m -> !reader.equals(m.getSenderId()))
            .toList();
        if (unread.isEmpty()) {
            return;
        }
        unread.forEach(m -> m.getReadBy().add(reader));
        repo.saveAll(unread);

        // Notify the room so senders can render read indicators
        ChatMessage receipt = new ChatMessage();
        receipt.setRoomId(roomId);
        receipt.setSenderId(userId);
        receipt.setMessageType(MessageType.CHAT);
        receipt.setContent("READ_RECEIPT");
        receipt.setTimestamp(Instant.now());
        broker.convertAndSend("/topic/room/" + roomId + "/receipts", receipt);
    }

    // ── REST: paginated history ───────────────────────────────────────────────

    @RestController
    @RequestMapping("/api/rooms")
    class RoomHistoryController {

        @GetMapping("/{roomId}/messages")
        public Page<ChatMessage> getHistory(
                @PathVariable String roomId,
                @RequestParam(defaultValue = "0")  int page,
                @RequestParam(defaultValue = "50") int size) {
            size = Math.min(size, 100);

            // FIX-K: video rooms have no history — return an empty page
            // instead of querying MongoDB for documents that never exist.
            if (roomId != null && roomId.startsWith(VIDEO_ROOM_PREFIX)) {
                return Page.empty(PageRequest.of(page, size));
            }

            return repo.findByRoomIdOrderByTimestampDesc(
                roomId, PageRequest.of(page, size)
            );
        }

        /**
         * FIX-2: GET /api/rooms/{roomId}/unread?userId=xxx
         * Returns the count of messages in the room not yet read by the user.
         * Backed by the readBy array that markRoomAsRead() now maintains.
         */
        @GetMapping("/{roomId}/unread")
        public long getUnreadCount(@PathVariable String roomId,
                                   @RequestParam String userId) {
            if (roomId != null && roomId.startsWith(VIDEO_ROOM_PREFIX)) {
                return 0;
            }
            return repo.countByRoomIdAndReadByNotContaining(roomId, userId);
        }
    }
}