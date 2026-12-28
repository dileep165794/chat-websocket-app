export const environment = {
  production: true,

  // Relative paths: Spring Boot serves this app, so API and WebSocket are on the same address
  wsUrl:  '/ws-chat',
  apiUrl: '/api',

  reconnect: {
    maxAttempts:   10,
    initialDelay:  1000,
    maxDelay:      30000,
    backoffFactor: 2
  }
};
