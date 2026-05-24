// FIXED FILE — src/app/video-call/video-call.component.ts
//
// NEW FEATURE — text chat during video call:
//   FIX-J: when matched, both peers compute the SAME private room id from
//          their two user ids (chat.buildPrivateRoomId) and subscribe to it.
//          chatMessages[] holds the conversation, sendChat() publishes.
//          The room + subscription are torn down on Next / hang up so the
//          next partner gets a fresh, empty chat.
//
// All previous fixes preserved (FIX-1 … FIX-H).

import {
  Component, OnInit, OnDestroy, AfterViewInit,
  ViewChild, ElementRef, ChangeDetectorRef, NgZone
} from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { filter, take, takeUntil } from 'rxjs/operators';
import { ChatService } from '../services/chat.service';
import { ChatMessage } from '../models/chat-message.model';

type CallState = 'idle' | 'waiting' | 'connecting' | 'connected' | 'ended';

@Component({
  selector: 'app-video-call',
  templateUrl: './video-call.component.html',
  styleUrls: ['./video-call.component.scss'],
})
export class VideoCallComponent implements OnInit, OnDestroy, AfterViewInit {

  @ViewChild('localVideo')  localVideoRef!:  ElementRef<HTMLVideoElement>;
  @ViewChild('remoteVideo') remoteVideoRef!: ElementRef<HTMLVideoElement>;
  @ViewChild('chatScroll')  chatScrollRef?:  ElementRef<HTMLDivElement>;

  state:        CallState = 'idle';
  partnerId:    string    = '';
  queueSize:    number    = 0;
  callDuration: number    = 0;
  micOn:        boolean   = true;
  camOn:        boolean   = true;
  userId:       string    = '';

  partnerCamOn: boolean = true;
  partnerMicOn: boolean = true;

  // FIX-J: private chat state
  chatOpen:      boolean        = false;
  chatMessages:  ChatMessage[]  = [];
  chatDraft:     string         = '';
  unreadCount:   number         = 0;
  private privateRoomId: string = '';

  private localStream?:    MediaStream;
  private remoteStream?:   MediaStream;
  private peerConnection?: RTCPeerConnection;
  private destroy$  = new Subject<void>();
  private timer?:   ReturnType<typeof setInterval>;
  private isCaller  = false;

  private matchedAlready      = false;
  private signalingInProgress = false;
  private isLeaving           = false;

  private pendingCandidates: string[] = [];
  private remoteDescSet = false;

  private signalsSubscribed   = false;   // FIX-4: prevent double subscription

  private localStreamReady!: Promise<void>;
  private localStreamReadyResolve!: () => void;

  private readonly ICE_SERVERS = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'turn:openrelay.metered.ca:80',  username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
    ]
  };

  constructor(
    private chat:   ChatService,
    private router: Router,
    private cdr:    ChangeDetectorRef,
    private zone:   NgZone,
  ) {
    this.localStreamReady = new Promise<void>(resolve => {
      this.localStreamReadyResolve = resolve;
    });
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  ngOnInit(): void {
    this.userId = this.chat.userId;
    this.chat.connect('video');

    if (this.chat.isConnectedPublic()) {
      this.chat.subscribeToVideoSignals(this.userId);
      this.subscribeToSignals();
      this.subscribeToPrivateChat();   // FIX-J
      this.joinQueueWhenReady();
    } else {
      this.chat.status$
        .pipe(filter(s => s === 'CONNECTED'), take(1), takeUntil(this.destroy$))
        .subscribe(() => {
          this.chat.subscribeToVideoSignals(this.userId);
          this.subscribeToSignals();
          this.subscribeToPrivateChat();   // FIX-J
          this.joinQueueWhenReady();
        });
    }
  }

  ngAfterViewInit(): void {
    this.startLocalStream();
  }

  ngOnDestroy(): void {
    this.isLeaving = true;
    this.chat.publishRaw('/app/video.signal', {
      type: 'LEAVE_QUEUE', fromUserId: this.userId
    });
    this.chat.leavePrivateChat();   // FIX-J
    this.hangup();
    this.destroy$.next();
    this.destroy$.complete();
  }

  // ── Camera ────────────────────────────────────────────────────────────────

  private async startLocalStream(): Promise<void> {
    try {
      // FIX-echo: explicit audio constraints. The shorthand `audio: true` lets
      // browsers (especially on Android, iOS Safari, and some Linux setups)
      // skip echo cancellation, which makes your own voice come back through
      // the partner's mic. Forcing these three flags fixes the loopback.
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl:  true,
        },
      });
      const el = this.localVideoRef?.nativeElement;
      if (el) {
        // FIX-echo-local: enforce mute on the local preview EVERY time
        // srcObject is assigned. The `muted` HTML attribute only applies
        // on initial render; some browsers (Chrome on Android, Safari)
        // un-mute the element when srcObject is set programmatically,
        // which makes the user hear their own microphone through their
        // own speakers — sounding like the call has an echo even when
        // there is no partner connected.
        el.muted = true;
        el.volume = 0;
        el.setAttribute('muted', 'true');
        el.srcObject = this.localStream;
        el.play().catch(() => {});
      }
      console.log('[Video] Local stream ready, tracks:', this.localStream.getTracks().length);
    } catch (e: any) {
      console.warn('[Video] Camera not available:', e?.message);
      this.camOn = false;
      this.micOn = false;
    } finally {
      this.localStreamReadyResolve();
    }
  }

  // ── Queue ─────────────────────────────────────────────────────────────────

  private async joinQueueWhenReady(): Promise<void> {
    await this.localStreamReady;
    this.joinQueue();
  }

  joinQueue(): void {
    if (this.isLeaving) return;
    this.matchedAlready      = false;
    this.signalingInProgress = false;
    this.pendingCandidates   = [];
    this.remoteDescSet       = false;
    this.partnerCamOn        = true;
    this.partnerMicOn        = true;
    // FIX-J: clear chat from the previous partner
    this.resetChat();
    this.state = 'waiting';
    this.chat.publishRaw('/app/video.signal', {
      type: 'JOIN_QUEUE', fromUserId: this.userId
    });
    this.cdr.markForCheck();
  }

  next(): void {
    this.isLeaving = true;
    this.closePeerConnection();
    this.stopTimer();
    this.chat.leavePrivateChat();   // FIX-J
    this.partnerId           = '';
    this.matchedAlready      = false;
    this.signalingInProgress = false;
    this.pendingCandidates   = [];
    this.remoteDescSet       = false;
    this.partnerCamOn        = true;
    this.partnerMicOn        = true;
    this.resetChat();               // FIX-J
    this.state = 'waiting';
    this.cdr.markForCheck();

    this.chat.publishRaw('/app/video.signal', {
      type: 'NEXT', fromUserId: this.userId
    });

    setTimeout(() => {
      this.isLeaving = false;
      this.joinQueue();
    }, 600);
  }

  endCall(): void {
    this.isLeaving = true;
    this.chat.publishRaw('/app/video.signal', {
      type: 'LEAVE_QUEUE', fromUserId: this.userId
    });
    this.chat.leavePrivateChat();   // FIX-J
    this.hangup();
    this.router.navigate(['/room/general']);
  }

  // ── FIX-J: Private text chat ──────────────────────────────────────────────

  private subscribeToPrivateChat(): void {
    this.chat.privateChat$
      .pipe(takeUntil(this.destroy$))
      .subscribe((msg: ChatMessage) => {
        this.zone.run(() => {
          // ignore messages from rooms we are no longer in
          if (msg.roomId !== this.privateRoomId) return;
          this.chatMessages.push(msg);
          // unread badge only counts the partner's messages while panel is closed
          if (!this.chatOpen && msg.senderId !== this.userId) {
            this.unreadCount++;
          }
          this.cdr.markForCheck();
          this.scrollChatToBottom();
        });
      });
  }

  /** Called when a MATCH happens — establishes the shared private room. */
  private startPrivateChat(): void {
    this.privateRoomId = this.chat.buildPrivateRoomId(this.userId, this.partnerId);
    this.chat.subscribeToPrivateChat(this.privateRoomId);
    console.log('[Video] Private chat room:', this.privateRoomId);
  }

  private resetChat(): void {
    this.chatMessages  = [];
    this.chatDraft     = '';
    this.unreadCount   = 0;
    this.chatOpen      = false;
    this.privateRoomId = '';
  }

  toggleChat(): void {
    this.chatOpen = !this.chatOpen;
    if (this.chatOpen) {
      this.unreadCount = 0;
      this.scrollChatToBottom();
    }
    this.cdr.markForCheck();
  }

  sendChat(): void {
    const text = this.chatDraft.trim();
    if (!text || !this.privateRoomId || this.state !== 'connected') return;
    this.chat.sendPrivateMessage(this.privateRoomId, text);
    this.chatDraft = '';
    this.cdr.markForCheck();
  }

  onChatKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      this.sendChat();
    }
  }

  isMine(msg: ChatMessage): boolean {
    return msg.senderId === this.userId;
  }

  private scrollChatToBottom(): void {
    setTimeout(() => {
      const el = this.chatScrollRef?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    }, 50);
  }

  // ── Signal handling ───────────────────────────────────────────────────────

  private subscribeToSignals(): void {
    if (!this.chat.videoSignal$) return;

    // FIX-4: ngOnInit has two entry paths (already-connected vs wait-for-
    // connect). If both ran, this stream would be subscribed twice and every
    // signal handled twice. Guard so it only ever subscribes once.
    if (this.signalsSubscribed) return;
    this.signalsSubscribed = true;

    this.chat.videoSignal$
      .pipe(takeUntil(this.destroy$))
      .subscribe(async (event: any) => {
        console.log('[Video] Signal:', event.type, event);

        switch (event.type) {

          case 'MATCH':
            if (this.matchedAlready) {
              console.warn('[Video] Ignoring duplicate MATCH');
              return;
            }
            this.matchedAlready = true;
            this.partnerId      = event.fromUserId;
            this.isCaller       = this.userId > event.fromUserId;
            this.state          = 'connecting';
            console.log('[Video] MATCH — I am', this.isCaller ? 'CALLER' : 'CALLEE',
                        'partner:', this.partnerId);
            this.startPrivateChat();   // FIX-J: set up the shared chat room
            this.cdr.markForCheck();
            await this.setupPeerConnection();
            if (this.isCaller) {
              setTimeout(() => this.createOffer(), 400);
            }
            break;

          case 'OFFER':
            if (this.isCaller) return;
            if (this.signalingInProgress) return;
            this.signalingInProgress = true;
            this.partnerId = event.fromUserId;
            if (!this.peerConnection) {
              await this.setupPeerConnection();
            }
            await this.handleOffer(event.sdp);
            this.signalingInProgress = false;
            break;

          case 'ANSWER':
            if (!this.isCaller) return;
            if (this.peerConnection?.signalingState === 'have-local-offer') {
              await this.handleAnswer(event.sdp);
            }
            break;

          case 'ICE':
            if (event.candidate) await this.handleIce(event.candidate);
            break;

          case 'MEDIA_STATE':
            this.zone.run(() => {
              this.partnerCamOn = event.camOn ?? true;
              this.partnerMicOn = event.micOn ?? true;
              this.cdr.markForCheck();
            });
            break;

          case 'LEAVE_QUEUE':
            if (this.isLeaving || this.state === 'waiting') return;
            this.closePeerConnection();
            this.stopTimer();
            this.chat.leavePrivateChat();   // FIX-J
            this.partnerId           = '';
            this.matchedAlready      = false;
            this.signalingInProgress = false;
            this.pendingCandidates   = [];
            this.remoteDescSet       = false;
            this.partnerCamOn        = true;
            this.partnerMicOn        = true;
            this.resetChat();               // FIX-J
            this.state = 'waiting';
            this.cdr.markForCheck();
            // FIX-7: longer delay (2.5s instead of 1s) so the partner's NEXT
            // event and our auto-rejoin don't ping-pong instantly. With the
            // server-side cooldown of 30s, a new third user can claim the slot
            // before we re-queue and get re-paired with the same person.
            setTimeout(() => {
              if (!this.isLeaving) this.joinQueue();
            }, 2500);
            break;

          case 'QUEUE_UPDATE':
            this.queueSize = event.queueSize ?? 0;
            this.cdr.markForCheck();
            break;

          case 'SERVER_RESET':
            // FIX-3: the backend restarted and lost all queue/pair state.
            // Tear down any active call and re-join the queue cleanly so we
            // don't hang forever in 'connecting' against a partner the server
            // no longer knows about.
            console.warn('[Video] SERVER_RESET received — rebuilding queue state');
            if (this.isLeaving) break;
            this.closePeerConnection();
            this.stopTimer();
            this.chat.leavePrivateChat();
            this.partnerId           = '';
            this.matchedAlready      = false;
            this.signalingInProgress = false;
            this.pendingCandidates   = [];
            this.remoteDescSet       = false;
            this.partnerCamOn        = true;
            this.partnerMicOn        = true;
            this.resetChat();
            this.state = 'waiting';
            this.cdr.markForCheck();
            setTimeout(() => {
              if (!this.isLeaving) this.joinQueue();
            }, 800);
            break;
        }
      });
  }

  // ── WebRTC ────────────────────────────────────────────────────────────────

  private async setupPeerConnection(): Promise<void> {
    await this.localStreamReady;

    this.closePeerConnection();
    this.remoteDescSet     = false;
    this.pendingCandidates = [];
    this.peerConnection = new RTCPeerConnection(this.ICE_SERVERS);

    this.remoteStream = new MediaStream();
    const remoteEl = this.remoteVideoRef?.nativeElement;
    if (remoteEl) {
      remoteEl.srcObject = this.remoteStream;
    }

    if (this.localStream && this.localStream.getTracks().length > 0) {
      this.localStream.getTracks().forEach(track =>
        this.peerConnection!.addTrack(track, this.localStream!)
      );
      console.log('[Video] Added', this.localStream.getTracks().length, 'local tracks');
    } else {
      this.peerConnection.addTransceiver('video', { direction: 'recvonly' });
      this.peerConnection.addTransceiver('audio', { direction: 'recvonly' });
      console.log('[Video] No local stream — added recvonly transceivers');
    }

    this.peerConnection.ontrack = (ev) => {
      console.log('[WebRTC] ontrack fired, kind:', ev.track.kind);
      this.zone.run(() => {
        this.remoteStream!.addTrack(ev.track);
        const el = this.remoteVideoRef?.nativeElement;
        if (el) {
          // FIX-8: only assign srcObject if it isn't already pointing at this
          // stream. The browser interrupts any in-flight play() when srcObject
          // is reassigned, producing "AbortError: play() interrupted by a new
          // load request" on every track that follows the first. We set it
          // once, then let play() resolve cleanly.
          if (el.srcObject !== this.remoteStream) {
            el.srcObject = this.remoteStream!;
          }
          if (el.paused) {
            el.play().catch(err => console.warn('[Video] remote play() blocked:', err));
          }
        }
        this.markConnected();
      });
    };

    this.peerConnection.onicecandidate = (ev) => {
      if (ev.candidate && this.partnerId) {
        this.chat.publishRaw('/app/video.signal', {
          type:        'ICE',
          fromUserId:  this.userId,
          toUserId:    this.partnerId,
          candidate:   JSON.stringify(ev.candidate),
        });
      }
    };

    this.peerConnection.onconnectionstatechange = () => {
      const s = this.peerConnection?.connectionState;
      console.log('[WebRTC] connectionState:', s);
      if (s === 'connected') this.zone.run(() => this.markConnected());
    };

    this.peerConnection.oniceconnectionstatechange = () => {
      const s = this.peerConnection?.iceConnectionState;
      console.log('[WebRTC] iceConnectionState:', s);
      if (s === 'connected' || s === 'completed') {
        this.zone.run(() => this.markConnected());
      }
    };
  }

  private markConnected(): void {
    if (this.state === 'connected') return;
    console.log('[Video] → state: connected');
    this.state = 'connected';
    this.startTimer();
    this.sendMediaState();
    this.cdr.markForCheck();
  }

  private async createOffer(): Promise<void> {
    if (!this.peerConnection) return;
    try {
      const offer = await this.peerConnection.createOffer();
      await this.peerConnection.setLocalDescription(offer);
      console.log('[Video] Sending OFFER to', this.partnerId);
      this.chat.publishRaw('/app/video.signal', {
        type:        'OFFER',
        fromUserId:  this.userId,
        toUserId:    this.partnerId,
        sdp:         JSON.stringify(offer),
      });
    } catch (e) { console.error('[Video] createOffer error:', e); }
  }

  private async handleOffer(sdpStr: string): Promise<void> {
    if (!sdpStr) return;
    try {
      await this.peerConnection!.setRemoteDescription(
        new RTCSessionDescription(JSON.parse(sdpStr))
      );
      this.remoteDescSet = true;
      for (const c of this.pendingCandidates) {
        await this.peerConnection!.addIceCandidate(new RTCIceCandidate(JSON.parse(c)));
      }
      this.pendingCandidates = [];

      const answer = await this.peerConnection!.createAnswer();
      await this.peerConnection!.setLocalDescription(answer);
      console.log('[Video] Sending ANSWER to', this.partnerId);
      this.chat.publishRaw('/app/video.signal', {
        type:        'ANSWER',
        fromUserId:  this.userId,
        toUserId:    this.partnerId,
        sdp:         JSON.stringify(answer),
      });
    } catch (e) { console.error('[Video] handleOffer error:', e); }
  }

  private async handleAnswer(sdpStr: string): Promise<void> {
    if (!sdpStr || !this.peerConnection) return;
    try {
      await this.peerConnection.setRemoteDescription(
        new RTCSessionDescription(JSON.parse(sdpStr))
      );
      this.remoteDescSet = true;
      for (const c of this.pendingCandidates) {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(JSON.parse(c)));
      }
      this.pendingCandidates = [];
    } catch (e) { console.error('[Video] handleAnswer error:', e); }
  }

  private async handleIce(candidateStr: string): Promise<void> {
    if (!this.peerConnection) return;
    try {
      if (!this.remoteDescSet) {
        this.pendingCandidates.push(candidateStr);
        return;
      }
      await this.peerConnection.addIceCandidate(
        new RTCIceCandidate(JSON.parse(candidateStr))
      );
    } catch (e) { console.error('[Video] ICE error:', e); }
  }

  private sendMediaState(): void {
    if (!this.partnerId) return;
    this.chat.publishRaw('/app/video.signal', {
      type:       'MEDIA_STATE',
      fromUserId: this.userId,
      toUserId:   this.partnerId,
      camOn:      this.camOn,
      micOn:      this.micOn,
    });
  }

  // ── Controls ──────────────────────────────────────────────────────────────

  toggleMic(): void {
    this.micOn = !this.micOn;
    this.localStream?.getAudioTracks().forEach(t => t.enabled = this.micOn);
    this.sendMediaState();
  }

  toggleCam(): void {
    this.camOn = !this.camOn;
    this.localStream?.getVideoTracks().forEach(t => t.enabled = this.camOn);
    this.sendMediaState();
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private closePeerConnection(): void {
    this.peerConnection?.close();
    this.peerConnection = undefined;
    this.remoteStream   = undefined;
    const el = this.remoteVideoRef?.nativeElement;
    if (el) el.srcObject = null;
  }

  private hangup(): void {
    this.closePeerConnection();
    this.stopTimer();
    this.localStream?.getTracks().forEach(t => t.stop());
    this.localStream = undefined;
    this.state = 'ended';
  }

  private startTimer(): void {
    this.stopTimer();
    this.callDuration = 0;
    this.timer = setInterval(() => {
      this.callDuration++;
      this.cdr.markForCheck();
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.callDuration = 0;
  }

  get durationLabel(): string {
    const m = Math.floor(this.callDuration / 60).toString().padStart(2, '0');
    const s = (this.callDuration % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }
}