package com.chat.websocket.repository;

import com.chat.websocket.model.UserSession;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface UserSessionRepository extends MongoRepository<UserSession, String> {

    /**
     * All active sessions in a room (TTL-expired docs already deleted by MongoDB).
     * Used to build the online users list.
     */
    List<UserSession> findByRoomId(String roomId);

    /**
     * Find a specific user's session in a room — used for upsert logic.
     */
    Optional<UserSession> findByRoomIdAndUserId(String roomId, String userId);

    /**
     * Remove a session when the user explicitly disconnects.
     * MongoDB TTL will also clean it up if this call is missed (e.g. crash).
     */
    void deleteByRoomIdAndUserId(String roomId, String userId);

    /**
     * Remove all sessions for a user across all rooms — on full disconnect.
     */
    void deleteByUserId(String userId);

    /**
     * Count online users in a room — lightweight alternative to loading full docs.
     */
    long countByRoomId(String roomId);
}
