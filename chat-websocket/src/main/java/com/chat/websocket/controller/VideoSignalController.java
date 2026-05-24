package com.chat.websocket.controller;

import com.chat.websocket.model.VideoSignalEvent;
import com.chat.websocket.service.VideoQueueService;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;

// FIXED FILE — VideoSignalController.java
// FIX-E: MEDIA_STATE is relayed to the target user just like OFFER/ANSWER/ICE.

@Controller
public class VideoSignalController {

    private final VideoQueueService queueService;

    public VideoSignalController(VideoQueueService queueService) {
        this.queueService = queueService;
    }

    @MessageMapping("/video.signal")
    public void handleSignal(@Payload VideoSignalEvent event,
                             SimpMessageHeaderAccessor headers) {

        String userId = event.getFromUserId();
        if (userId == null || userId.isEmpty()) {
            userId = headers.getSessionId();
            event.setFromUserId(userId);
        }

        System.out.println(">>> VIDEO SIGNAL: " + event.getType() + " from " + userId);

        switch (event.getType()) {
            case JOIN_QUEUE:
                queueService.joinQueue(userId);
                break;
            case NEXT:
                queueService.nextUser(userId);
                break;
            case LEAVE_QUEUE:
                queueService.disconnectUser(userId);
                break;
            case OFFER:
            case ANSWER:
            case ICE:
            case MEDIA_STATE:                 // FIX-E
                queueService.relaySignal(event);
                break;
            default:
                break;
        }
    }
}