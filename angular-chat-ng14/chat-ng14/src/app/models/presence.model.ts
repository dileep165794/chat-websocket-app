export type PresenceEventType = 'TYPING' | 'TYPING_LIST' | 'ONLINE_LIST';

export interface PresenceEvent {
  type:         PresenceEventType;
  roomId:       string;
  typingUsers?: string[];
  onlineUsers?: string[];
}

export interface TypingUser {
  userId:    string;
  expiresAt: number;
}
