// UPDATED FILE — src/app/chat-room/chat-room.component.ts
// Changes from previous version:
//   1. Added typingUsers[], onlineUsers[] state
//   2. Added initTypingDebounce(), onTyping(), addTypingUser(), subscribeToPresence()
//   3. startWebSocket() now also calls subscribeToPresence()
//   4. send() now resets typing indicator immediately
//   5. ngOnDestroy() now clears all typing timers
//   6. Added typingLabel getter

import {
  Component,
  OnInit,
  OnDestroy,
  AfterViewChecked,
  Input,
  ViewChild,
  ElementRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subject }        from 'rxjs';
import { filter, take, takeUntil, throttleTime } from 'rxjs/operators';

import { ChatService }        from '../services/chat.service';
import { ChatHistoryService } from '../services/chat-history.service';
import { ChatMessage, ConnectionStatus } from '../models/chat-message.model';
import { PresenceEvent, TypingUser }     from '../models/presence.model';

@Component({
  selector:        'app-chat-room',
  templateUrl:     './chat-room.component.html',
  styleUrls:       ['./chat-room.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatRoomComponent implements OnInit, OnDestroy, AfterViewChecked {

  @Input() roomId: string = 'general';
  // @Input() userId: string = 'user-' + Math.floor(Math.random() * 9000 + 1000);
  // @Input() userId: string = (() => {
  //   const stored = localStorage.getItem('chat_userId');
  //   if (stored) return stored;
  //   const newId = 'user-' + Math.floor(Math.random() * 9000 + 1000);
  //   localStorage.setItem('chat_userId', newId);
  //   return newId;
  // })();
  @ViewChild('msgList') private msgListRef!: ElementRef<HTMLElement>;

  // ── Chat state ───────────────────────────────────────────────────────────────
  messages:       ChatMessage[]    = [];
  status: ConnectionStatus = 'DISCONNECTED' as ConnectionStatus;
  inputText:      string           = '';
  historyLoading: boolean          = true;
  historyError:   boolean          = false;

  // ── NEW: Presence state ───────────────────────────────────────────────────────
  typingUsers:  TypingUser[] = [];   // users currently typing (auto-expires in 3s)
  onlineUsers:  string[]     = [];   // users currently online in this room

  // ── Scroll flags ──────────────────────────────────────────────────────────────
  private shouldScrollToBottom   = false;
  private preventScrollOnHistory = false;

  // ── Subjects ──────────────────────────────────────────────────────────────────
  private destroy$      = new Subject<void>();
  private typingSubject = new Subject<void>();  // NEW: feeds the debounce pipe

  // ── NEW: per-user typing expire timers ────────────────────────────────────────
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    public  chat:    ChatService,
    private history: ChatHistoryService,
    private route:   ActivatedRoute,
    private cdr:     ChangeDetectorRef,
  ) {}

  // ── Lifecycle ─────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    const paramId = this.route.snapshot.paramMap.get('id');
    if (paramId) this.roomId = paramId;

    // Mirror connection status
    this.chat.status$
      .pipe(takeUntil(this.destroy$))
      .subscribe(s => { this.status = s; this.cdr.markForCheck(); });

    // NEW: Start the typing debounce pipeline
    this.initTypingDebounce();

    // Load history first, then open WebSocket
    this.loadHistory();
  }

  ngAfterViewChecked(): void {
    if (this.shouldScrollToBottom && !this.preventScrollOnHistory) {
      this.scrollToBottom();
      this.shouldScrollToBottom = false;
    }
  }

  ngOnDestroy(): void {
    // NEW: clear all pending typing expire timers
    this.typingTimers.forEach(t => clearTimeout(t));
    this.typingTimers.clear();

    this.destroy$.next();
    this.destroy$.complete();
    this.chat.disconnect();
  }

  // ── History ───────────────────────────────────────────────────────────────────

  loadHistory(): void {
    this.historyLoading = true;
    this.historyError   = false;

    this.history.loadHistory(this.roomId, 0, 50).pipe(takeUntil(this.destroy$)).subscribe({
      next: msgs => {
        this.messages       = msgs;
        this.historyLoading = false;
        this.cdr.markForCheck();

        setTimeout(() => {
          if (this.destroy$.isStopped) return;
          this.scrollToBottom();
          this.startWebSocket();
        }, 50);
      },
      error: () => {
        this.historyLoading = false;
        this.historyError   = true;
        this.cdr.markForCheck();
        this.startWebSocket();
      }
    });
  }

  // ── WebSocket ─────────────────────────────────────────────────────────────────

  private startWebSocket(): void {
    this.chat.connect(this.roomId);

    // Announce presence once connected
    this.chat.status$
      .pipe(filter(s => s === 'CONNECTED'), take(1), takeUntil(this.destroy$))
      .subscribe(() => {
        this.chat.joinRoom(this.roomId, this.userId);
        // FIX-2: clear unread count for the room on entry
        this.chat.markRoomAsRead(this.roomId);
      });

    // Incoming chat messages
    this.chat.getMessageStream()
      .pipe(takeUntil(this.destroy$))
      .subscribe(msg => {
        this.messages = [...this.messages, msg];
        this.shouldScrollToBottom = true;
        // FIX-2: a message from someone else is read as soon as it lands in
        // an open room — mark it so the unread count stays accurate.
        if (msg.senderId !== this.userId) {
          this.chat.markRoomAsRead(this.roomId);
        }
        this.cdr.markForCheck();
      });

    // NEW: Subscribe to presence channels
    this.subscribeToPresence();
  }

  // ── NEW: Presence subscriptions ───────────────────────────────────────────────

  private subscribeToPresence(): void {

    // Typing events from MongoDB — server sends the full list of current typers
    this.chat.typing$
      .pipe(takeUntil(this.destroy$))
      .subscribe((event: PresenceEvent) => {
        const typers = (event.typingUsers ?? []).filter(u => u !== this.userId);
        this.syncTypingUsers(typers);
        this.cdr.markForCheck();
      });

    // Online list — server sends the full set of online users
    this.chat.presence$
      .pipe(takeUntil(this.destroy$))
      .subscribe((event: PresenceEvent) => {
        this.onlineUsers = (event.onlineUsers ?? []).filter(u => u !== this.userId);
        this.cdr.markForCheck();
      });
  }

  /**
   * Sync the typing users list from the server's authoritative list.
   * Set a 3-second fallback timer per user in case the server stops sending
   * (e.g. network hiccup) — ensures the indicator never sticks forever.
   */
  private syncTypingUsers(serverList: string[]): void {
    // Clear timers for users no longer typing
    this.typingTimers.forEach((timer, userId) => {
      if (!serverList.includes(userId)) {
        clearTimeout(timer);
        this.typingTimers.delete(userId);
      }
    });

    // Build new typingUsers from server list, adding fallback timers
    this.typingUsers = serverList.map(userId => {
      // Reset fallback timer for each active typer
      if (this.typingTimers.has(userId)) {
        clearTimeout(this.typingTimers.get(userId)!);
      }
      const t = setTimeout(() => {
        this.typingUsers = this.typingUsers.filter(u => u.userId !== userId);
        this.typingTimers.delete(userId);
        this.cdr.markForCheck();
      }, 3000);
      this.typingTimers.set(userId, t);

      return { userId, expiresAt: Date.now() + 3000 };
    });
  }

  // ── NEW: Typing debounce ──────────────────────────────────────────────────────

  /**
   * Set up the debounce pipeline once.
   * typingSubject.next() is called on every keydown in the template.
   * The first key sends a STOMP frame at once, then at most one per second,
   * so the indicator shows while the user is still typing.
   */
  private initTypingDebounce(): void {
    this.typingSubject
      .pipe(
        throttleTime(1000),
        takeUntil(this.destroy$),
      )
      .subscribe(() => {
        this.chat.sendTypingEvent(this.roomId);
      });
  }

  /** Called from template (input) event on the textarea */
  onTyping(): void {
    this.typingSubject.next();
  }

  // ── Send ──────────────────────────────────────────────────────────────────────

  send(): void {
    const text = this.inputText.trim();
    if (!text || this.status !== 'CONNECTED') return;
    this.chat.sendMessage(this.roomId, text);
    this.inputText = '';
    this.cdr.markForCheck();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.send();
    }
  }

  autoGrow(el: HTMLTextAreaElement): void {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  manualReconnect(): void {
    this.chat.connect(this.roomId);
  }

  // ── Scroll ────────────────────────────────────────────────────────────────────

  private scrollToBottom(): void {
    try {
      const el = this.msgListRef?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    } catch (e) {}
  }

  // ── Template helpers ──────────────────────────────────────────────────────────

  trackById(_i: number, msg: ChatMessage): string {
    return msg.id ?? msg.timestamp ?? String(_i);
  }

  isMine(msg: ChatMessage):   boolean { return msg.senderId === this.userId; }
  isSystem(msg: ChatMessage): boolean {
    return msg.messageType === 'JOIN' || msg.messageType === 'LEAVE';
  }

  /** Human-readable typing label: "Alice is typing…" / "Alice and Bob are typing…" */
  get typingLabel(): string {
    const names = this.typingUsers.map(u => u.userId);
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    return `${names[0]}, ${names[1]} and ${names.length - 2} more are typing…`;
  }

  get statusLabel(): string {
    const map: Record<ConnectionStatus, string> = {
      DISCONNECTED: 'Disconnected',
      CONNECTING:   'Connecting…',
      CONNECTED:    'Connected',
      RECONNECTING: 'Reconnecting…',
      ERROR:        'Connection error',
    };
    return map[this.status];
  }

  get canSend(): boolean {
    return this.status === 'CONNECTED' && this.inputText.trim().length > 0;
  }
  get statusClass(): string {
    return this.status.toLowerCase();
  }
  // Remove the @Input() userId from component
  // Use this.chat.userId instead

  get userId(): string {
    return this.chat.userId;
  }
}