package com.chat.websocket.repository;

import com.chat.websocket.model.TypingEvent;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface TypingEventRepository extends MongoRepository<TypingEvent, String> {

    /**
     * All users currently typing in a room.
     * Documents older than 5s are already gone (deleted by MongoDB TTL).
     */
    List<TypingEvent> findByRoomId(String roomId);

    /**
     * Find existing typing doc for this user — used for upsert.
     */
    Optional<TypingEvent> findByRoomIdAndUserId(String roomId, String userId);

    /**
     * Remove typing indicator immediately when user sends a message.
     */
    void deleteByRoomIdAndUserId(String roomId, String userId);
}
