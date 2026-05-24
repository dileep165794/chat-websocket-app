package com.chat.websocket.model;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;

import java.time.Instant;

/**
 * Tracks who is currently online in which room.
 *
 * TTL index on 'expiresAt' — MongoDB automatically deletes this document
 * after the timestamp passes. No manual cleanup code needed.
 *
 * A session is refreshed (upserted) every time the user sends any STOMP frame.
 * If the user closes the tab without a clean disconnect, MongoDB deletes the
 * document after TTL_SECONDS, keeping the online list accurate.
 */
@Document(collection = "user_sessions")
public class UserSession {

    // TTL in seconds — document auto-deleted by MongoDB after this
    public static final int TTL_SECONDS = 30;

    @Id
    private String id;              // sessionId from STOMP headers

    @Field("userId")
    private String userId;

    @Field("roomId")
    private String roomId;

    @Field("status")
    private String status;          // "ONLINE" | "AWAY"

    @Field("connectedAt")
    private Instant connectedAt;

    /**
     * TTL index — MongoDB daemon checks this every ~60s and deletes
     * documents where expiresAt < now. Setting expireAfterSeconds=0
     * means "delete exactly at the timestamp in this field".
     */
    @Indexed(expireAfterSeconds = 0)
    @Field("expiresAt")
    private Instant expiresAt;      // set to now + TTL_SECONDS on every upsert

    // ── Constructors ──────────────────────────────────────────────────────────

    public UserSession() {}

    public UserSession(String sessionId, String userId, String roomId) {
        this.id          = sessionId;
        this.userId      = userId;
        this.roomId      = roomId;
        this.status      = "ONLINE";
        this.connectedAt = Instant.now();
        this.expiresAt   = Instant.now().plusSeconds(TTL_SECONDS);
    }

    /** Refresh TTL — call on every heartbeat or message from this user */
    public void refresh() {
        this.expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
    }

    // ── Getters / Setters ─────────────────────────────────────────────────────

    public String  getId()          { return id; }
    public String  getUserId()      { return userId; }
    public String  getRoomId()      { return roomId; }
    public String  getStatus()      { return status; }
    public Instant getConnectedAt() { return connectedAt; }
    public Instant getExpiresAt()   { return expiresAt; }

    public void setId(String id)                 { this.id = id; }
    public void setUserId(String userId)         { this.userId = userId; }
    public void setRoomId(String roomId)         { this.roomId = roomId; }
    public void setStatus(String status)         { this.status = status; }
    public void setConnectedAt(Instant t)        { this.connectedAt = t; }
    public void setExpiresAt(Instant t)          { this.expiresAt = t; }
}
