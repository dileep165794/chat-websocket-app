package com.chat.websocket.model;

import java.util.List;
import java.util.Set;

/**
 * Ephemeral broadcast DTO — sent over STOMP to subscribers.
 * The source data (UserSession, TypingEvent) IS persisted to MongoDB,
 * but this DTO itself is only a broker message, never saved directly.
 */
public class PresenceEvent {

	public enum Type { TYPING, TYPING_LIST, ONLINE_LIST }

    private Type         type;
    private String       roomId;
    private String       userId;       // for TYPING events only
    private Set<String>  onlineUsers;    // for ONLINE_LIST
    private List<String> typingUsers;    // for TYPING_LIST

    public PresenceEvent() {}

    // ── Factories ─────────────────────────────────────────────────────────────

    public static PresenceEvent onlineList(String roomId, Set<String> users) {
        PresenceEvent e = new PresenceEvent();
        e.type        = Type.ONLINE_LIST;
        e.roomId      = roomId;
        e.onlineUsers = users;
        return e;
    }

    public static PresenceEvent typingList(String roomId, List<String> users) {
        PresenceEvent e = new PresenceEvent();
        e.type        = Type.TYPING_LIST;
        e.roomId      = roomId;
        e.typingUsers = users;
        return e;
    }

    // ── Getters / Setters ─────────────────────────────────────────────────────

    public Type         getType()         { return type; }
    public String       getRoomId()       { return roomId; }
    public Set<String>  getOnlineUsers()  { return onlineUsers; }
    public List<String> getTypingUsers()  { return typingUsers; }
    public String       getUserId()       { return userId; }

    public void setType(Type t)                   { this.type = t; }
    public void setRoomId(String r)               { this.roomId = r; }
    public void setOnlineUsers(Set<String> u)     { this.onlineUsers = u; }
    public void setTypingUsers(List<String> u)    { this.typingUsers = u; }
    public void setUserId(String userId)          { this.userId = userId; }
}
