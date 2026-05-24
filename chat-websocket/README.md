# Chat WebSocket — Spring Boot

## Where to place each file

```
YOUR-PROJECT-ROOT/
│
├── pom.xml                          ← replace / merge with your existing pom.xml
│
└── src/
    └── main/
        ├── java/
        │   └── com/chat/websocket/
        │       │
        │       ├── ChatWebsocketApplication.java     ← main class (already exists if generated via Spring Initializr)
        │       │
        │       ├── config/
        │       │   └── WebSocketConfig.java          ← NEW  (WebSocket + STOMP broker setup)
        │       │
        │       ├── controller/
        │       │   └── ChatController.java           ← NEW  (@MessageMapping + REST history endpoint)
        │       │
        │       ├── model/
        │       │   ├── ChatMessage.java              ← NEW  (MongoDB document + indexes)
        │       │   └── MessageType.java              ← NEW  (CHAT | JOIN | LEAVE | FILE enum)
        │       │
        │       └── repository/
        │           └── ChatMessageRepository.java    ← NEW  (MongoRepository + query methods)
        │
        └── resources/
            └── application.properties               ← update with your MongoDB URI
```

## Quick-start

1. Make sure MongoDB is running locally on port 27017, OR update the URI in `application.properties`.
2. Run `mvn clean install` then `mvn spring-boot:run`.
3. The WebSocket endpoint will be available at:
   `ws://localhost:8080/ws-chat`
4. Angular connects via SockJS to `http://localhost:4200` → proxied to `http://localhost:8080`.

## Angular connection snippet

```typescript
import * as SockJS from 'sockjs-client';
import { Client } from '@stomp/stompjs';

const client = new Client({
  webSocketFactory: () => new SockJS('http://localhost:8080/ws-chat'),
  onConnect: () => {
    // Subscribe to room
    client.subscribe('/topic/room/room123', (msg) => {
      console.log(JSON.parse(msg.body));
    });

    // Send a message
    client.publish({
      destination: '/app/chat.send',
      body: JSON.stringify({
        roomId: 'room123',
        content: 'Hello!',
        messageType: 'CHAT'
      })
    });
  }
});

client.activate();
```

## Package naming

If your base package is different (e.g. `com.mycompany.myapp`), do a
find-and-replace: `com.chat.websocket` → `com.mycompany.myapp` across all `.java` files.
