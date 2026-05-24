package com.chat.websocket.model;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

// FIXED FILE — VideoSignalEvent.java
//
// FIX-2:  @JsonAlias("userId") on fromUserId so frontend can send either field
// FIX-E:  added MEDIA_STATE enum + camOn / micOn fields for partner mute state

@JsonIgnoreProperties(ignoreUnknown = true)
public class VideoSignalEvent {

    public enum Type {
        JOIN_QUEUE,
        LEAVE_QUEUE,
        MATCH,
        OFFER,
        ANSWER,
        ICE,
        NEXT,
        QUEUE_UPDATE,
        MEDIA_STATE,   // FIX-E: partner toggled camera or mic
        SERVER_RESET   // FIX-3: backend restarted — clients must re-join the queue
    }

    private Type   type;

    @JsonAlias("userId")
    private String fromUserId;

    private String toUserId;
    private String roomId;
    private String sdp;
    private String candidate;
    private int    queueSize;

    // FIX-E: media-state payload
    private Boolean camOn;
    private Boolean micOn;

    public VideoSignalEvent() {}

    // ── Getters / Setters ─────────────────────────────────────────────────────
    public Type    getType()        { return type; }
    public String  getFromUserId()  { return fromUserId; }
    public String  getToUserId()    { return toUserId; }
    public String  getRoomId()      { return roomId; }
    public String  getSdp()         { return sdp; }
    public String  getCandidate()   { return candidate; }
    public int     getQueueSize()   { return queueSize; }
    public Boolean getCamOn()       { return camOn; }
    public Boolean getMicOn()       { return micOn; }

    public void setType(Type t)           { this.type = t; }
    public void setFromUserId(String u)   { this.fromUserId = u; }
    public void setToUserId(String u)     { this.toUserId = u; }
    public void setRoomId(String r)       { this.roomId = r; }
    public void setSdp(String s)          { this.sdp = s; }
    public void setCandidate(String c)    { this.candidate = c; }
    public void setQueueSize(int q)       { this.queueSize = q; }
    public void setCamOn(Boolean c)       { this.camOn = c; }
    public void setMicOn(Boolean m)       { this.micOn = m; }
}