package com.chat.websocket.controller;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Gives the browser its STUN/TURN servers for video calls. The TURN login comes
 * from the environment (TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL), so it is
 * never committed to Git.
 */
@RestController
public class IceServerController {

    @Value("${turn.urls:}")
    private String[] turnUrls;

    @Value("${turn.username:}")
    private String turnUsername;

    @Value("${turn.credential:}")
    private String turnCredential;

    @GetMapping("/api/ice-servers")
    public List<Map<String, Object>> iceServers() {
        List<Map<String, Object>> servers = new ArrayList<>();
        servers.add(Map.of("urls",
                List.of("stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302")));

        // A badly formed address would break video in the browser, so skip it
        List<String> urls = Arrays.stream(turnUrls)
                .map(String::trim)
                .filter(u -> u.startsWith("turn:") || u.startsWith("turns:"))
                .toList();
        if (!urls.isEmpty() && !turnUsername.isBlank() && !turnCredential.isBlank()) {
            servers.add(Map.of("urls", urls,
                    "username", turnUsername.trim(),
                    "credential", turnCredential.trim()));
        }
        return servers;
    }
}
