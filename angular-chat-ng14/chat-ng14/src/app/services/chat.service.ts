// FIXED FILE — src/app/services/chat.service.ts
//
// FIX-M (stuck on CONNECTING after navigation/reload):
//   Previous bug: disconnect() called client.deactivate() AND set status to
//   'DISCONNECTED'.  ChatRoomComponent's ngOnDestroy called disconnect() on
//   every route change — including when the user navigated to the video page.
//   When the user came back, connect() set status to 'CONNECTING' and called
//   client.activate() on an already-deactivated Client. STOMP.js leaves a
//   half-deactivated client in a state where activate() silently does
//   nothing — onConnect never fires — and status stays on CONNECTING forever.
//
//   Fix:
//     1. disconnect() no longer deactivates the underlying WebSocket. It only
//        clears the active room subscriptions. The single shared connection
//        stays alive across route changes.
//     2. New leaveCurrentRoom() method that components can call on destroy if
//        they only want to unsubscribe from a room (chat-room uses this).
//     3. connect() detects the broken-deactivated state and rebuilds the
//        client from scratch as a safety net.
//
//   All previous fixes preserved (FIX-1 sessionStorage userId, FIX-I private chat).

import { Injectable, OnDestroy } from '@angular/core';
import { Client, IMessage, StompSubscription, IFrame } from '@stomp/stompjs';
import * as SockJS from 'sockjs-client';
import {
  BehaviorSubject,
  Observable,
  Subject,
  Subscription,
  timer,
} from 'rxjs';
import { filter, take } from 'rxjs/operators';

import { ChatMessage, ConnectionStatus } from '../models/chat-message.model';
import { PresenceEvent }                 from '../models/presence.model';
import { environment }                   from '../../environments/environment';

const RC = environment.reconnect;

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
  private retrySub?:       Subscription;

  private activeRoomId?:   string;
  private privateRoomId?:  string;
  private attempts = 0;

  constructor() {
    this.buildClient();
  }

  ngOnDestroy(): void {
    // FIX-M: only fully destroy when the WHOLE service is destroyed (app close)
    this.cancelRetry();
    this.leaveRoom();
    this.leavePrivateChat();
    if (this.client?.active) {
      this.client.deactivate();
    }
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  connect(roomId: string): void {
    if (roomId === this.activeRoomId && this.isConnected()) return;

    // FIX-M: if the client got deactivated previously, rebuild it before activating
    if (!this.client || (this.client as any).deactivated === true) {
      this.buildClient();
    }

    if (this.isConnected()) {
      this.leaveRoom();
    }

    this.activeRoomId = roomId;
    this.attempts     = 0;
    this.setStatus('CONNECTING');

    if (!this.client.active) {
      this.client.activate();
    } else {
      this.subscribeToRoom(roomId);
    }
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
    this.cancelRetry();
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
    this.client = new Client({
      webSocketFactory: () => new (SockJS as any)(environment.wsUrl),
      heartbeatIncoming: 4000,
      heartbeatOutgoing: 4000,
      reconnectDelay: 0,

      // FIX-1: send the real userId as a STOMP CONNECT header so the backend
      // PresenceEventListener can identify the user without Spring Security.
      // Without this, the backend falls back to the random sessionId and the
      // online list shows session IDs instead of "user-xxxx".
      connectHeaders: { userId: this.userId },

      onConnect: (_frame: IFrame) => {
        console.log('[ChatService] ✅ CONNECTED');
        this.attempts = 0;
        this.cancelRetry();
        this.setStatus('CONNECTED');
        if (this.activeRoomId) {
          this.subscribeToRoom(this.activeRoomId);
        }
        if (this.privateRoomId) {
          this.subscribeToPrivateChat(this.privateRoomId);
        }
      },

      onDisconnect: (_frame: IFrame) => {
        console.log('[ChatService] 🔌 DISCONNECTED');
        this.setStatus('DISCONNECTED');
      },

      onStompError: (frame: IFrame) => {
        console.error('[ChatService] STOMP error:', frame.headers['message']);
        this.setStatus('ERROR');
        this.scheduleReconnect();
      },

      onWebSocketError: (_event: Event) => {
        console.error('[ChatService] WebSocket error');
        this.setStatus('ERROR');
        this.scheduleReconnect();
      },

      onWebSocketClose: (_event: CloseEvent) => {
        if (this.activeRoomId) {
          console.warn('[ChatService] ⚡ Connection closed unexpectedly');
          this.scheduleReconnect();
        }
      },

      debug: (msg: string) => {
        if (!environment.production) console.debug('[STOMP]', msg);
      },
    });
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

  private scheduleReconnect(): void {
    if (this.attempts >= RC.maxAttempts) {
      console.error(`[ChatService] ❌ Max reconnect attempts reached`);
      this.setStatus('ERROR');
      return;
    }

    const delay = Math.min(
      RC.initialDelay * Math.pow(RC.backoffFactor, this.attempts),
      RC.maxDelay
    );

    this.attempts++;
    this.setStatus('RECONNECTING');
    console.warn(`[ChatService] 🔄 Reconnect ${this.attempts}/${RC.maxAttempts} in ${delay}ms`);

    this.retrySub = timer(delay).subscribe(() => {
      this.buildClient();
      this.client.activate();
    });
  }

  private cancelRetry(): void {
    this.retrySub?.unsubscribe();
    this.retrySub = undefined;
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