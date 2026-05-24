package com.chat.websocket.model;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.CompoundIndexes;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Document(collection = "chat_messages")
@CompoundIndexes({
    // Primary query pattern: fetch history for a room, newest first
    @CompoundIndex(
        name       = "room_timestamp_idx",
        def        = "{'roomId': 1, 'timestamp': -1}",
        background = true
    ),
    // Secondary: filter by sender within a room
    @CompoundIndex(
        name       = "room_sender_idx",
        def        = "{'roomId': 1, 'senderId': 1, 'timestamp': -1}",
        background = true
    )
})
public class ChatMessage {

    @Id
    private String id;                          // MongoDB ObjectId

    @Field("roomId")
    @Indexed                                    // standalone index for room-only queries
    private String roomId;

    @Field("senderId")
    private String senderId;

    @Field("recipientId")                       // null = broadcast, set = DM
    private String recipientId;

    @Field("content")
    private String content;

    @Field("messageType")
    private MessageType messageType;            // CHAT | JOIN | LEAVE | FILE

    @Field("timestamp")
    private Instant timestamp;                  // UTC, for sorting & range queries

    @Field("readBy")
    private List<String> readBy = new ArrayList<>();  // user IDs who have read it

    @Field("attachmentUrl")
    private String attachmentUrl;               // nullable, for file messages

    // ── Getters ────────────────────────────────────────────────────────────────

    public String getId()              { return id; }
    public String getRoomId()          { return roomId; }
    public String getSenderId()        { return senderId; }
    public String getRecipientId()     { return recipientId; }
    public String getContent()         { return content; }
    public MessageType getMessageType(){ return messageType; }
    public Instant getTimestamp()      { return timestamp; }
    public List<String> getReadBy()    { return readBy; }
    public String getAttachmentUrl()   { return attachmentUrl; }

    // ── Setters ────────────────────────────────────────────────────────────────

    public void setId(String id)                        { this.id = id; }
    public void setRoomId(String roomId)                { this.roomId = roomId; }
    public void setSenderId(String senderId)            { this.senderId = senderId; }
    public void setRecipientId(String recipientId)      { this.recipientId = recipientId; }
    public void setContent(String content)              { this.content = content; }
    public void setMessageType(MessageType messageType) { this.messageType = messageType; }
    public void setTimestamp(Instant timestamp)         { this.timestamp = timestamp; }
    public void setReadBy(List<String> readBy)          { this.readBy = readBy; }
    public void setAttachmentUrl(String attachmentUrl)  { this.attachmentUrl = attachmentUrl; }
}
