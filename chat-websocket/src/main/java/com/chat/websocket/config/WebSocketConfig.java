package com.chat.websocket.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.web.socket.config.annotation.*;

@Configuration
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    // FIX-5: two separate properties.
    //   - allowed-origins: exact strings, used by REST CORS in CorsConfig
    //   - allowed-origin-patterns: supports wildcards (e.g. https://*.ngrok-free.dev)
    //     used by the WebSocket handshake, since SockJS opens new subdomains
    //     and ngrok hands out a new domain every tunnel restart.
    @Value("${app.cors.allowed-origin-patterns}")
    private String[] allowedOriginPatterns;

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        // In-memory broker for topic subscriptions
        registry.enableSimpleBroker("/topic", "/queue");

        // Prefix for @MessageMapping methods (client SENDs to /app/*)
        registry.setApplicationDestinationPrefixes("/app");

        // For user-specific messages (private DMs)
        registry.setUserDestinationPrefix("/user");

        // Deliver to each client in the order sent (MATCH after LEAVE_QUEUE, etc.)
        registry.setPreservePublishOrder(true);
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        // Handle each client's frames in order (SUBSCRIBE before the first SEND)
        registry.setPreserveReceiveOrder(true);
        registry
            .addEndpoint("/ws-chat")                         // WebSocket handshake URL
            .setAllowedOriginPatterns(allowedOriginPatterns) // FIX-5: wildcard-aware
            .withSockJS();                                   // SockJS fallback for older browsers
    }

    /**
     * FIX-1: Capture the "userId" CONNECT header sent by the Angular client and
     * store it in the WebSocket session attributes. PresenceEventListener then
     * reads it back on SUBSCRIBE / DISCONNECT events, so presence is keyed by
     * the real userId instead of the random STOMP sessionId.
     *
     * This is the lightweight alternative to enabling Spring Security just to
     * populate a Principal.
     */
    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new ChannelInterceptor() {
            @Override
            public Message<?> preSend(Message<?> message, MessageChannel channel) {
                StompHeaderAccessor accessor = MessageHeaderAccessor
                    .getAccessor(message, StompHeaderAccessor.class);

                if (accessor != null
                        && StompCommand.CONNECT.equals(accessor.getCommand())) {
                    String userId = accessor.getFirstNativeHeader("userId");
                    if (userId != null && !userId.isEmpty()
                            && accessor.getSessionAttributes() != null) {
                        accessor.getSessionAttributes().put("userId", userId);
                    }
                }
                return message;
            }
        });
    }
}