package com.chat.websocket.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * FIX-5: real CORS enforcement for the REST API.
 *
 * Uses allowedOriginPatterns (not allowedOrigins) so it supports wildcards
 * like https://*.ngrok-free.dev. Important for dev: ngrok-free assigns a
 * new subdomain every restart, and editing application.properties each
 * time would be painful. Pattern matching solves it.
 *
 * Spring requires allowedOriginPatterns whenever allowCredentials=true is
 * combined with any wildcard — allowedOrigins("*") with credentials is
 * rejected at startup by Spring's own CORS validator.
 *
 * For production: replace https://*.ngrok-free.dev with your real domain
 * and remove the wildcards.
 */
@Configuration
public class CorsConfig implements WebMvcConfigurer {

    @Value("${app.cors.allowed-origin-patterns}")
    private String[] allowedOriginPatterns;

    @Value("${app.cors.allowed-methods}")
    private String[] allowedMethods;

    @Value("${app.cors.allowed-headers}")
    private String[] allowedHeaders;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOriginPatterns(allowedOriginPatterns)
                .allowedMethods(allowedMethods)
                .allowedHeaders(allowedHeaders)
                .allowCredentials(true)
                .maxAge(3600);
    }
}