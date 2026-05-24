package com.chat.websocket.model;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.CompoundIndexes;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;

import java.time.Instant;

/**
 * Tracks who is currently typing in a room.
 *
 * TTL of 5 seconds — if no new typing event arrives within 5s,
 * MongoDB deletes the document and the user disappears from the
 * typing indicator automatically.
 *
 * This is an upsert pattern: one document per (roomId + userId) pair,
 * refreshed on every typing event received.
 */
@Document(collection = "typing_events")
@CompoundIndexes({
    @CompoundIndex(
        name   = "room_user_idx",
        def    = "{'roomId': 1, 'userId': 1}",
        unique = true      // one doc per user per room — enables upsert
    )
})
public class TypingEvent {

    // Typing indicator disappears after 5 seconds of silence
    public static final int TTL_SECONDS = 5;

    @Id
    private String id;

    @Field("roomId")
    private String roomId;

    @Field("userId")
    private String userId;

    @Field("typingAt")
    private Instant typingAt;

    /**
     * TTL index — MongoDB auto-deletes 5 seconds after this timestamp.
     * Every new typing event from the same user upserts this field,
     * effectively resetting the countdown.
     */
    @Indexed(expireAfterSeconds = 0)
    @Field("expiresAt")
    private Instant expiresAt;

    // ── Constructors ──────────────────────────────────────────────────────────

    public TypingEvent() {}

    public TypingEvent(String roomId, String userId) {
        this.roomId    = roomId;
        this.userId    = userId;
        this.typingAt  = Instant.now();
        this.expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
    }

    /** Reset the TTL — call on every new typing event */
    public void refresh() {
        this.typingAt  = Instant.now();
        this.expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
    }

    // ── Getters / Setters ─────────────────────────────────────────────────────

    public String  getId()       { return id; }
    public String  getRoomId()   { return roomId; }
    public String  getUserId()   { return userId; }
    public Instant getTypingAt() { return typingAt; }
    public Instant getExpiresAt(){ return expiresAt; }

    public void setId(String id)           { this.id = id; }
    public void setRoomId(String r)        { this.roomId = r; }
    public void setUserId(String u)        { this.userId = u; }
    public void setTypingAt(Instant t)     { this.typingAt = t; }
    public void setExpiresAt(Instant t)    { this.expiresAt = t; }
}
