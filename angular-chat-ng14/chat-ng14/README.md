# Angular Chat — Setup for Node 14.21.3 / npm 6.14.18

## Exact compatible versions used

| Package              | Version  | Reason                              |
|----------------------|----------|-------------------------------------|
| `@angular/cli`       | 14.2.13  | Last Angular version supporting Node 14 |
| `@stomp/stompjs`     | 6.1.2    | v7+ requires Node 16+               |
| `sockjs-client`      | 1.6.1    | Stable, works with Node 14          |
| `typescript`         | ~4.7.2   | Required by Angular 14              |
| `rxjs`               | ~7.5.0   | Compatible with Angular 14          |

---

## Step 1 — Copy files into your project

```
angular-chat/               ← project root
│
├── angular.json
├── package.json
├── proxy.conf.json
├── tsconfig.json
├── tsconfig.app.json
├── tsconfig.spec.json
│
└── src/
    ├── index.html
    ├── main.ts
    ├── polyfills.ts
    ├── styles.scss
    │
    ├── environments/
    │   ├── environment.ts          ← dev config (wsUrl, reconnect)
    │   └── environment.prod.ts     ← production config
    │
    └── app/
        ├── app.module.ts
        ├── app-routing.module.ts
        ├── app.component.ts/html/scss
        │
        ├── models/
        │   └── chat-message.model.ts
        │
        ├── services/
        │   └── chat.service.ts     ← core WebSocket service
        │
        └── chat-room/
            ├── chat-room.component.ts
            ├── chat-room.component.html
            └── chat-room.component.scss
```

---

## Step 2 — Install dependencies

```bash
npm install
```

This installs Angular 14, @stomp/stompjs v6, sockjs-client v1 —
all compatible with Node 14.21.3 and npm 6.14.18.

---

## Step 3 — Start Spring Boot first

Make sure your Spring Boot app is running on port 8080:
```bash
# In your Spring Boot project
mvn spring-boot:run
```

---

## Step 4 — Start Angular dev server

```bash
npm start
# Same as: ng serve --proxy-config proxy.conf.json
```

The proxy forwards `/ws-chat` and `/api` to `localhost:8080` automatically —
no CORS configuration needed in development.

Open: http://localhost:4200

---

## Step 5 — Test different rooms

- `http://localhost:4200/room/general`
- `http://localhost:4200/room/support`
- `http://localhost:4200/room/room123`

Open two browser tabs to the same URL and watch messages sync in real time.

---

## Reconnection behaviour

| Attempt | Delay  |
|---------|--------|
| 1st     | 1 s    |
| 2nd     | 2 s    |
| 3rd     | 4 s    |
| 4th     | 8 s    |
| 5th     | 16 s   |
| 6–10th  | 30 s   |

After 10 failed attempts the status bar shows **"Connection error"** with a
manual **Reconnect** button.

Adjust limits in `src/environments/environment.ts`:
```typescript
reconnect: {
  maxAttempts:   10,
  initialDelay:  1000,
  maxDelay:      30000,
  backoffFactor: 2
}
```

---

## Build for production

```bash
npm run build
# Output in dist/angular-chat/
```

Remember to update `src/environments/environment.prod.ts` with your real
WebSocket URL before building.
