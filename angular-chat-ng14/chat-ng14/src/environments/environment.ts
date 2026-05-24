export const environment = {
  production: false,

  // Relative path — proxy.conf.json forwards it to localhost:8080
  // No CORS issues in development
   wsUrl:  '/ws-chat',
   apiUrl: '/api',

  reconnect: {
    maxAttempts:   10,
    initialDelay:  1000,   // ms — first retry after 1 s
    maxDelay:      30000,  // ms — cap at 30 s
    backoffFactor: 2       // doubles each attempt: 1s→2s→4s→8s→16s→30s…
  }
};
