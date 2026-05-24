package com.chat.websocket.model;

public enum MessageType {
    CHAT,   // regular text message
    JOIN,   // user joined the room
    LEAVE,  // user left the room
    FILE    // file / attachment message
}
