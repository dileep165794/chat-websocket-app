import { Injectable, OnDestroy } from '@angular/core';
import { Client, IMessage, StompSubscription, IFrame } from '@stomp/stompjs';
import * as SockJS from 'sockjs-client';
import {
  BehaviorSubject,
  Observable,
  Subject,
} from 'rxjs';
import { filter, take } from 'rxjs/operators';

import { ChatMessage, ConnectionStatus } from '../models/chat-message.model';
import { PresenceEvent }                 from '../models/presence.model';
import { environment }                   from '../../environments/environment';

const RECONNECT_DELAY_MS = 3000;

@Injectable({ providedIn: 'root' })
export class ChatService implements OnDestroy {

  get userId(): string {
    let id = sessionStorage.getItem('chat_userId');
    if (!id) {
      id = 'user-' + Math.random().toString(36).slice(2, 9);
      sessionStorage.setItem('chat_userId', id);
    }
    return id;
  }

  // ── Public streams ──────────────────────────────────────────────────────────

  private readonly _messages$ = new Subject<ChatMessage>();
  readonly messages$: Observable<ChatMessage> = this._messages$.asObservable();

  private readonly _status$ = new BehaviorSubject<ConnectionStatus>('DISCONNECTED');
  readonly status$: Observable<ConnectionStatus> = this._status$.asObservable();

  private readonly _typing$ = new Subject<PresenceEvent>();
  readonly typing$: Observable<PresenceEvent> = this._typing$.asObservable();

  private readonly _presence$ = new Subject<PresenceEvent>();
  readonly presence$: Observable<PresenceEvent> = this._presence$.asObservable();

  private readonly _privateChat$ = new Subject<ChatMessage>();
  readonly privateChat$: Observable<ChatMessage> = this._privateChat$.asObservable();

  // ── Private state ───────────────────────────────────────────────────────────

  private client!: Client;
  private roomSub?:        StompSubscription;
  private typingSub?:      StompSubscription;
  private presenceSub?:    StompSubscription;
  private privateChatSub?: StompSubscription;

  private activeRoomId?:   string;
  private privateRoomId?:  string;
  private connectedAs?:    string;   // the name the open socket was created with

  constructor() {
    this.buildClient();
  }

  ngOnDestroy(): void {
    this.client.deactivate();
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  connect(roomId: string): void {
    // A different name was chosen since the socket opened: start a new one
    if (this.client.active && this.connectedAs !== this.userId) {
      this.reset();
    }

    this.activeRoomId = roomId;

    if (this.isConnected()) {
      // The socket is already open (for example after a video call), so
      // onConnect will not run again. Subscribe and report CONNECTED here.
      this.subscribeToRoom(roomId);
      this.setStatus('CONNECTED');
      return;
    }

    this.setStatus('CONNECTING');
    if (!this.client.active) {
      this.client.activate();
    }
  }

  /** Close the connection and forget all state (used by "Change name"). */
  reset(): void {
    const old = this.client;
    this.activeRoomId = this.privateRoomId = undefined;
    this.forgetSubscriptions();
    this.buildClient();
    old.deactivate();
    this.setStatus('DISCONNECTED');
  }

  sendMessage(roomId: string, content: string): void {
    const payload: ChatMessage = { roomId, content, messageType: 'CHAT', senderId: this.userId };
    if (this.isConnected()) {
      this.publish('/app/chat.send', payload);
    } else {
      this._status$
        .pipe(filter(s => s === 'CONNECTED'), take(1))
        .subscribe(() => this.publish('/app/chat.send', payload));
    }
  }

  joinRoom(roomId: string, userId: string): void {
    this.publish('/app/chat.send', {
      roomId,
      content: `${userId} joined`,
      senderId: userId,
      messageType: 'JOIN',
    });
  }

  sendTypingEvent(roomId: string): void {
    if (!this.isConnected()) return;
    this.publish('/app/typing', { roomId, userId: this.userId, type: 'TYPING' });
  }

  /**
   * FIX-2: tell the backend the user has read all messages in this room.
   * Call this when a chat room is opened or regains focus. The backend
   * updates each message's readBy array and the unread count goes to zero.
   */
  markRoomAsRead(roomId: string): void {
    if (!this.isConnected()) return;
    this.publish('/app/chat.read', { roomId, senderId: this.userId, messageType: 'CHAT' });
  }

  getMessageStream(): Observable<ChatMessage> {
    return this.messages$;
  }

  /**
   * FIX-M: previously named disconnect(). This now just leaves the current
   * room — the underlying WebSocket stays alive so navigating back is fast
   * and reliable. Use destroy() only when shutting down the whole app.
   *
   * The old name is kept as an alias for backward compatibility.
   */
  leaveCurrentRoom(): void {
    this.leaveRoom();
    this.leavePrivateChat();
    this.activeRoomId = undefined;
    // Keep the client alive so the next connect() is instant
  }

  /** Backward-compat alias — does NOT kill the WebSocket anymore. */
  disconnect(): void {
    this.leaveCurrentRoom();
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private buildClient(): void {
    // Callbacks check `client !== this.client` so a replaced client cannot
    // change the state of the new one.
    const client: Client = new Client({
      webSocketFactory: () => new (SockJS as any)(environment.wsUrl),
      heartbeatIncoming: 4000,
      heartbeatOutgoing: 4000,
      // STOMP.js retries by itself, so there is only ever one connection
      reconnectDelay: RECONNECT_DELAY_MS,

      // Send the current userId with every (re)connect so the backend can
      // identify the user without Spring Security.
      beforeConnect: () => {
        this.connectedAs = this.userId;
        client.connectHeaders = { userId: this.connectedAs };
      },

      onConnect: (_frame: IFrame) => {
        if (client !== this.client) return;
        console.log('[ChatService] ✅ CONNECTED');
        // Subscribe first, then report CONNECTED, so listeners that send
        // messages on CONNECTED do not miss the replies.
        if (this.activeRoomId) {
          this.subscribeToRoom(this.activeRoomId);
        }
        if (this.privateRoomId) {
          this.subscribeToPrivateChat(this.privateRoomId);
        }
        this.setStatus('CONNECTED');
      },

      onStompError: (frame: IFrame) => {
        console.error('[ChatService] STOMP error:', frame.headers['message']);
      },

      onWebSocketClose: (_event: CloseEvent) => {
        if (client !== this.client) return;
        // Subscriptions end with the socket
        this.forgetSubscriptions();
        this.setStatus(client.active ? 'RECONNECTING' : 'DISCONNECTED');
      },

      debug: (msg: string) => {
        if (!environment.production) console.debug('[STOMP]', msg);
      },
    });
    this.client = client;
  }

  private forgetSubscriptions(): void {
    this.roomSub = this.typingSub = this.presenceSub = undefined;
    this.privateChatSub = this.videoSub = this.videoQueueSub = undefined;
  }

  private subscribeToRoom(roomId: string): void {
    this.leaveRoom();

    this.roomSub = this.client.subscribe(
      `/topic/room/${roomId}`,
      (frame: IMessage) => {
        try { this._messages$.next(JSON.parse(frame.body)); }
        catch (e) { console.error('[ChatService] Failed to parse message:', e); }
      }
    );

    this.typingSub = this.client.subscribe(
      `/topic/room/${roomId}/typing`,
      (frame: IMessage) => {
        try { this._typing$.next(JSON.parse(frame.body)); }
        catch (e) { console.error('[ChatService] Failed to parse typing event:', e); }
      }
    );

    this.presenceSub = this.client.subscribe(
      `/topic/room/${roomId}/presence`,
      (frame: IMessage) => {
        try { this._presence$.next(JSON.parse(frame.body)); }
        catch (e) { console.error('[ChatService] Failed to parse presence event:', e); }
      }
    );

    console.log(`[ChatService] 📡 Subscribed to room: ${roomId}`);
  }

  private publish(destination: string, payload: any): void {
    this.client.publish({
      destination,
      body: JSON.stringify(payload),
    });
  }

  private leaveRoom(): void {
    this.roomSub?.unsubscribe();
    this.typingSub?.unsubscribe();
    this.presenceSub?.unsubscribe();
    this.roomSub = this.typingSub = this.presenceSub = undefined;
  }

  private isConnected(): boolean {
    return this.client?.connected === true;
  }

  private setStatus(s: ConnectionStatus): void {
    this._status$.next(s);
  }

  // ── Video signalling ────────────────────────────────────────────────────────

  private readonly _videoSignal$ = new Subject<any>();
  readonly videoSignal$: Observable<any> = this._videoSignal$.asObservable();
  private videoSub?: StompSubscription;
  private videoQueueSub?: StompSubscription;

  subscribeToVideoSignals(userId: string): void {
    if (!this.client?.connected) {
      console.warn('[ChatService] Cannot subscribe to video — not connected yet');
      return;
    }

    // FIX-4: guard against duplicate subscriptions.
    // subscribeToVideoSignals() can be invoked from multiple paths (component
    // init when already connected, and again after a reconnect). Without this
    // check the client ends up with two live subscriptions on the same topic
    // and every signal — OFFER/ANSWER/ICE — is delivered twice, corrupting the
    // WebRTC handshake.
    if (this.videoSub || this.videoQueueSub) {
      console.log('[ChatService] Video signals already subscribed — skipping');
      return;
    }

    this.videoSub = this.client.subscribe(
      `/topic/video/${userId}`,
      (frame: IMessage) => {
        try { this._videoSignal$.next(JSON.parse(frame.body)); } catch { }
      }
    );

    this.videoQueueSub = this.client.subscribe('/topic/video/queue', (frame: IMessage) => {
      try { this._videoSignal$.next(JSON.parse(frame.body)); } catch { }
    });
  }

  unsubscribeFromVideoSignals(): void {
    this.videoSub?.unsubscribe();
    this.videoQueueSub?.unsubscribe();
    this.videoSub = this.videoQueueSub = undefined;
  }

  publishRaw(destination: string, payload: any): void {
    if (!this.isConnected()) return;
    this.client.publish({
      destination,
      body: JSON.stringify(payload),
    });
  }

  isConnectedPublic(): boolean {
    return this.client?.connected === true;
  }

  // ── Private 1-on-1 chat (used during video calls) ───────────────────────────

  buildPrivateRoomId(userA: string, userB: string): string {
    const [first, second] = [userA, userB].sort();
    return `video-${first}_${second}`;
  }

  subscribeToPrivateChat(roomId: string): void {
    if (!this.client?.connected) {
      console.warn('[ChatService] Cannot subscribe to private chat — not connected');
      return;
    }
    this.privateChatSub?.unsubscribe();
    this.privateRoomId = roomId;
    this.privateChatSub = this.client.subscribe(
      `/topic/room/${roomId}`,
      (frame: IMessage) => {
        try { this._privateChat$.next(JSON.parse(frame.body)); }
        catch (e) { console.error('[ChatService] Failed to parse private message:', e); }
      }
    );
    console.log(`[ChatService] 💬 Subscribed to private chat: ${roomId}`);
  }

  sendPrivateMessage(roomId: string, content: string): void {
    const payload: ChatMessage = {
      roomId, content, messageType: 'CHAT', senderId: this.userId,
    };
    if (this.isConnected()) {
      this.publish('/app/chat.send', payload);
    } else {
      this._status$
        .pipe(filter(s => s === 'CONNECTED'), take(1))
        .subscribe(() => this.publish('/app/chat.send', payload));
    }
  }

  leavePrivateChat(): void {
    this.privateChatSub?.unsubscribe();
    this.privateChatSub = undefined;
    this.privateRoomId  = undefined;
  }
}