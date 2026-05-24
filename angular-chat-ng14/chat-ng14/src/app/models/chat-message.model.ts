// UPDATED FILE — src/app/models/chat-message.model.ts
// Change from previous version: SpringPage<T> interface added at the bottom

export type MessageType = 'CHAT' | 'JOIN' | 'LEAVE' | 'FILE';

export interface ChatMessage {
  id?:            string;
  roomId:         string;
  senderId?:      string;
  recipientId?:   string;
  content:        string;
  messageType:    MessageType;
  timestamp?:     string;
  readBy?:        string[];
  attachmentUrl?: string;
}

export interface ChatRoom {
  id:   string;
  name: string;
}

export type ConnectionStatus =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'ERROR';

// ── ADDED: Spring Boot Page<T> response shape ─────────────────────────────────
export interface SpringPage<T> {
  content:       T[];
  totalElements: number;
  totalPages:    number;
  number:        number;   // current page (0-based)
  size:          number;
  first:         boolean;
  last:          boolean;
}
