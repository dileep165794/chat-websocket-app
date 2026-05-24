export const environment = {
  production: true,

  // ← Replace with your real production WebSocket URL before deploying
  wsUrl:  'https://your-api.example.com/ws-chat',
  apiUrl: 'https://your-api.example.com/api',

  reconnect: {
    maxAttempts:   10,
    initialDelay:  1000,
    maxDelay:      30000,
    backoffFactor: 2
  }
};
