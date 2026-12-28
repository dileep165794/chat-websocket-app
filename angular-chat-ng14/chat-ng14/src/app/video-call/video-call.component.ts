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
import { environment } from '../../environments/environment';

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
  private destroyed           = false;

  private pendingCandidates: string[] = [];
  private remoteDescSet = false;

  private localStreamReady!: Promise<void>;
  private localStreamReadyResolve!: () => void;

  // STUN only until the server's list (with TURN, if configured) has loaded
  private iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  private iceServersReady: Promise<void> = Promise.resolve();

  // "connected" means the two users are paired; these describe the video link
  videoLinked = false;
  videoFailed = false;
  private linkTimer?: ReturnType<typeof setTimeout>;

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
    this.iceServersReady = this.loadIceServers();
    this.subscribeToSignals();
    this.subscribeToPrivateChat();   // FIX-J
    this.chat.connect('video');

    // Runs now if already connected, and again after every reconnect
    this.chat.status$
      .pipe(filter(s => s === 'CONNECTED'), takeUntil(this.destroy$))
      .subscribe(() => {
        this.chat.subscribeToVideoSignals(this.userId);
        // The server forgets a pairing when a socket drops
        if (this.state !== 'idle') this.resetCall();
        this.joinQueueWhenReady();
      });
  }

  ngAfterViewInit(): void {
    this.startLocalStream();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.isLeaving = true;
    this.destroy$.next();
    this.destroy$.complete();
    this.chat.publishRaw('/app/video.signal', {
      type: 'LEAVE_QUEUE', fromUserId: this.userId
    });
    this.chat.unsubscribeFromVideoSignals();
    this.chat.leaveCurrentRoom();   // also leaves the private chat
    this.hangup();
  }

  // ── Camera ────────────────────────────────────────────────────────────────

  private async startLocalStream(): Promise<void> {
    try {
      // FIX-echo: explicit audio constraints. The shorthand `audio: true` lets
      // browsers (especially on Android, iOS Safari, and some Linux setups)
      // skip echo cancellation, which makes your own voice come back through
      // the partner's mic. Forcing these three flags fixes the loopback.
      const audio = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl:  true,
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio });
        this.camOn = false;
      }
      if (this.destroyed) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      this.localStream = stream;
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

  private async loadIceServers(): Promise<void> {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 5000);
    try {
      const res = await fetch(`${environment.apiUrl}/ice-servers`, { signal: abort.signal });
      if (res.ok) this.iceServers = await res.json();
    } catch (e) {
      console.warn('[Video] Could not load ICE servers, using STUN only', e);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async joinQueueWhenReady(): Promise<void> {
    await this.localStreamReady;
    await this.iceServersReady;
    this.joinQueue();
  }

  joinQueue(): void {
    if (this.isLeaving || this.destroyed) return;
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
    this.resetCall();
    // NEXT already puts us back in the queue. Sending JOIN_QUEUE as well
    // would break up a new match made in the meantime.
    this.chat.publishRaw('/app/video.signal', {
      type: 'NEXT', fromUserId: this.userId
    });
  }

  /** Drop the current partner and show the waiting screen. */
  private resetCall(): void {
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
    this.chat.videoSignal$
      .pipe(takeUntil(this.destroy$))
      .subscribe(async (event: any) => {
        console.log('[Video] Signal:', event.type, event);

        // Ignore late signals from a partner we have already left
        const fromPartnerOnly = ['OFFER', 'ANSWER', 'ICE', 'MEDIA_STATE', 'LEAVE_QUEUE'];
        if (fromPartnerOnly.includes(event.type) && event.fromUserId !== this.partnerId) return;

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
              setTimeout(() => {
                if (this.partnerId === event.fromUserId) this.createOffer();
              }, 400);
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
            // The server has already put us back in its queue
            this.resetCall();
            break;

          case 'QUEUE_UPDATE':
            this.queueSize = event.queueSize ?? 0;
            this.cdr.markForCheck();
            break;

          case 'SERVER_RESET':
            // The backend restarted and lost all queue/pair state
            this.resetCall();
            this.joinQueue();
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
    this.peerConnection = new RTCPeerConnection({ iceServers: this.iceServers });
    // Some failures never report "failed", so give up waiting after 20 s
    this.linkTimer = setTimeout(() => {
      if (!this.videoLinked) { this.videoFailed = true; this.cdr.markForCheck(); }
    }, 20000);

    this.remoteStream = new MediaStream();
    const remoteEl = this.remoteVideoRef?.nativeElement;
    if (remoteEl) {
      remoteEl.srcObject = this.remoteStream;
    }

    const tracks = this.localStream?.getTracks() ?? [];
    tracks.forEach(track => this.peerConnection!.addTrack(track, this.localStream!));
    // Still receive whatever we cannot send (no camera or no microphone)
    (['video', 'audio'] as const).forEach(kind => {
      if (!tracks.some(t => t.kind === kind)) {
        this.peerConnection!.addTransceiver(kind, { direction: 'recvonly' });
      }
    });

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
        this.markConnected();   // paired; the picture may still be on its way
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
      this.zone.run(() => {
        if (s === 'connected') {
          this.videoLinked = true;
          this.videoFailed = false;
          this.markConnected();
        } else if (s === 'failed') {
          this.videoLinked = false;
          this.videoFailed = true;
        }
        this.cdr.markForCheck();
      });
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
    if (!this.localStream?.getAudioTracks().length) return;
    this.micOn = !this.micOn;
    this.localStream?.getAudioTracks().forEach(t => t.enabled = this.micOn);
    this.sendMediaState();
  }

  toggleCam(): void {
    if (!this.localStream?.getVideoTracks().length) return;
    this.camOn = !this.camOn;
    this.localStream?.getVideoTracks().forEach(t => t.enabled = this.camOn);
    this.sendMediaState();
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private closePeerConnection(): void {
    clearTimeout(this.linkTimer!);
    this.videoLinked = false;
    this.videoFailed = false;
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

  /** The server counts everyone waiting, including this user. */
  get othersWaiting(): number {
    return Math.max(0, this.queueSize - 1);
  }

  get durationLabel(): string {
    const m = Math.floor(this.callDuration / 60).toString().padStart(2, '0');
    const s = (this.callDuration % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }
}