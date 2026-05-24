package com.chat.websocket.repository;

import com.chat.websocket.model.ChatMessage;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;

@Repository
public interface ChatMessageRepository extends MongoRepository<ChatMessage, String> {

    /**
     * Load paginated history for a room — newest first.
     * Hits the compound index: { roomId: 1, timestamp: -1 }
     */
    Page<ChatMessage> findByRoomIdOrderByTimestampDesc(String roomId, Pageable pageable);

    /**
     * Cursor-based pagination (infinite scroll): messages older than a given timestamp.
     */
    List<ChatMessage> findByRoomIdAndTimestampBeforeOrderByTimestampDesc(
        String roomId, Instant before, Pageable pageable
    );

    /**
     * Unread message count for a user in a room.
     * Uses a projection — only reads readBy array, not full documents.
     */
    long countByRoomIdAndReadByNotContaining(String roomId, String userId);

    /**
     * FIX-2: all messages in a room not yet read by this user.
     * Used by markRoomAsRead() to bulk-update the readBy arrays.
     */
    List<ChatMessage> findByRoomIdAndReadByNotContaining(String roomId, String userId);
}