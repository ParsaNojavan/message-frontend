import {
  Component,
  inject,
  ViewChild,
  ElementRef,
  AfterViewChecked,
  OnDestroy,
  signal,
  HostListener,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  OnInit,
  effect,
  Pipe,
  PipeTransform
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ChatService } from '../../../services/chat/chat.service';
import { AuthService } from '../../../services/auth/auth.service';
import { MediaService, MediaUploadResponse } from '../../../services/media/media.service';
import { provideIcons, NgIconComponent } from '@ng-icons/core';
import { ContactsService } from '../../../services/chat/contacts.service';
import { Contact } from '../../../models/contact.model';
import 'emoji-picker-element';
import { AppleEmojiPickerComponent } from '../apple-emoji-picker.component';

// Lucide Icons
import {
  lucidePhone,
  lucideVideo,
  lucideSearch,
  lucideMoreVertical,
  lucideSend,
  lucidePaperclip,
  lucideSmile,
  lucideCheck,
  lucideCheckCheck,
  lucideClock,
  lucidePin,
  lucideReply,
  lucideCopy,
  lucideForward,
  lucidePencil,
  lucideTrash2,
  lucideImage,
  lucideFileText,
  lucideHeadphones,
  lucideCamera,
  lucideArrowLeft,
  lucideChevronRight,
  lucideChevronDown,
  lucideMessageSquare,
  lucideX,
  lucideMic,
  lucidePlay,
  lucidePause
} from '@ng-icons/lucide';

// Spartan UI Imports
import { HlmAvatarImports } from '@spartan-ng/helm/avatar';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmContextMenuImports } from '@spartan-ng/helm/context-menu';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmBubbleImports } from '@spartan-ng/helm/bubble';

import {
  UserProfileModalComponent,
  UserProfileData,
  VideoItem,
  FileItem
} from '../modals/user-dialog.component';
import { SearchMessagesDialogComponent } from '../modals/search-message.component';
import { MediaUploadModalComponent, UploadPayload } from '../modals/media-upload-modal.component';
import { CallPeer, CallService } from '../../../services/call/call.service';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  Message,
  MessageMediaItem,
  MessageReply,
  MessageUserDetail,
  ReactionSummaryItemWithUsers
} from '../../../models/message.model';
import { GroupItem } from '../../../services/chat/group.service';

@Pipe({
  name: 'telegramEmoji',
  standalone: true
})
export class TelegramEmojiPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private toCodePoints(emoji: string): string {
    return Array.from(emoji)
      .map(char => char.codePointAt(0)!)
      .filter(cp => cp !== 0xfe0f)
      .map(cp => cp.toString(16))
      .join('-');
  }

  transform(text: string | null | undefined, sizeClass = 'size-5 inline-block align-text-bottom'): SafeHtml {
    if (!text) return '';

    const escaped = this.escapeHtml(text);
    const emojiRegex = /(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/gu;

    const replaced = escaped.replace(emojiRegex, (match) => {
      const code = this.toCodePoints(match);
      const src = `https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/${code}.png`;
      return `<img src="${src}" alt="${match}" loading="lazy" onerror="this.replaceWith(document.createTextNode(this.alt))" class="${sizeClass} object-contain select-none pointer-events-none mx-0.5" />`;
    });

    return this.sanitizer.bypassSecurityTrustHtml(replaced);
  }
}

@Component({
  selector: 'app-chat-window',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [
    CommonModule,
    FormsModule,
    NgIconComponent,
    HlmAvatarImports,
    HlmButtonImports,
    HlmContextMenuImports,
    HlmDropdownMenuImports,
    HlmBubbleImports,
    UserProfileModalComponent,
    SearchMessagesDialogComponent,
    MediaUploadModalComponent,
    TelegramEmojiPipe,
    AppleEmojiPickerComponent
  ],
  providers: [
    provideIcons({
      lucidePhone,
      lucideVideo,
      lucideSearch,
      lucideMoreVertical,
      lucideSend,
      lucidePaperclip,
      lucideSmile,
      lucideCheck,
      lucideCheckCheck,
      lucideClock,
      lucidePin,
      lucideReply,
      lucideCopy,
      lucideForward,
      lucidePencil,
      lucideTrash2,
      lucideImage,
      lucideFileText,
      lucideHeadphones,
      lucideCamera,
      lucideArrowLeft,
      lucideChevronRight,
      lucideChevronDown,
      lucideMessageSquare,
      lucideX,
      lucideMic,
      lucidePlay,
      lucidePause
    })
  ],
  templateUrl: './chat-window.component.html'
})
export class ChatWindowComponent implements AfterViewChecked, OnDestroy, OnInit {
  readonly chatService = inject(ChatService);
  readonly callService = inject(CallService);
  private readonly mediaService = inject(MediaService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly contactsService = inject(ContactsService);

  messageText = '';
  @ViewChild('scrollContainer') private scrollContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('uploadModal') uploadModal!: MediaUploadModalComponent;
  @ViewChild('searchDialog', { read: ElementRef }) searchDialogRef?: ElementRef<HTMLElement>;
  @ViewChild(SearchMessagesDialogComponent) searchDialogComponent?: SearchMessagesDialogComponent;
  @ViewChild('emojiPicker') emojiPickerRef?: ElementRef<any>;
  @ViewChild('messageInput') private messageInputRef?: ElementRef<HTMLInputElement>;

  get currentUserId(): string {
    const user: any = this.authService.currentUser();
    if (!user) return '';
    return String(user.id || user._id || user.sub || user.userId || (typeof user === 'string' ? user : ''));
  }

  showScrollBottom = signal(false);
  private isNearBottom = true;
  private previousMessageCount = 0;
  private lastRoomId: string | number | null = null;

  // Cursor pagination scroll anchor state
  private isPrependingOlder = false;
  private prevScrollHeight = 0;
  private prevScrollTop = 0;

  isAttachmentOpen = signal(false);
  isEmojiOpen = signal(false);
  isUploadingMedia = signal(false);
  activeTab: 'emoji' | 'gif' | 'sticker' = 'emoji';
  showingReactionsForMsgId: string | number | null = null;
  highlightedMessageId = signal<string | number | null>(null);
  lazyUserFallback = signal<{ name: string; phone?: string; avatar?: string } | null>(null);

  // UI/UX States for Lightbox & Waveform Audio
  lightboxMedia = signal<MessageMediaItem | null>(null);
  playbackRates = signal<Record<string, number>>({});
  private waveformCache = new Map<string, number[]>();

  quickReactions = ['👍', '❤️', '🔥', '👏', '🎉', '😂', '😮', '😢', '😍', '🤔', '💯', '🙏', '✨', '⚡'];

  isRecording = signal(false);
  recordingDuration = signal('00:00');
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private recordingTimer: any = null;
  private recordingStartTime = 0;
  private audioStream: MediaStream | null = null;

  readonly isNotificationsEnabled = computed(() => {
    const active = this.chatService.activeConversation();
    if (!active?.mutedUntil) return true;
    const mutedDate = new Date(active.mutedUntil as any);
    return isNaN(mutedDate.getTime()) || mutedDate.getTime() <= Date.now();
  });

  readonly targetUserId = computed<string>(() => {
    if (this.lazyUserId) return this.lazyUserId;

    const activeChat: any = this.chatService.activeConversation();
    if (!activeChat) return '';

    if (activeChat.targetUserId) return String(activeChat.targetUserId);
    if (activeChat.partnerId) return String(activeChat.partnerId);
    if (activeChat.userId) return String(activeChat.userId);

    if (Array.isArray(activeChat.participants)) {
      const partner = activeChat.participants.find((p: any) => {
        const pId = String(p?._id || p?.id || p);
        return pId && pId !== this.currentUserId;
      });
      if (partner) {
        return String(partner._id || partner.id || partner);
      }
    }

    return '';
  });

  selectedUser = computed<UserProfileData>(() => {
    const activeChat = this.chatService.activeConversation();
    const lazyUser = this.lazyUserFallback();
    const activeName = activeChat?.name || lazyUser?.name || 'Unknown';

    return {
      id: this.targetUserId(),
      name: activeName,
      phone: activeChat?.phoneNumber || lazyUser?.phone,
      avatar: activeChat?.avatar || lazyUser?.avatar,
      isOnline: activeChat?.isOnline ?? false,
      bio: activeChat?.bio,
      lastSeen: 'last seen recently',
      avatarColor: 'bg-emerald-600 text-white',
      notificationsEnabled: this.isNotificationsEnabled()
    };
  });

  lazyUserId: string | null = null;

  constructor() {
    effect(() => {
      if (this.isEmojiOpen()) {
        setTimeout(() => {
          const picker = this.emojiPickerRef?.nativeElement;
          if (picker) {
            picker.dataSource = 'https://cdn.jsdelivr.net/npm/emoji-picker-element-data@^1/apple/en/emojibase.json';
          }
        });
      }
    });

    this.route.queryParamMap.subscribe(params => {
      const userId = params.get('userId');
      const nameFromQuery = params.get('name');
      const contactState = history.state?.contact;

      this.lazyUserId = userId;

      if (userId && !this.chatService.activeConversationId()) {
        const contactName = contactState?.customFirstName
          ? `${contactState.customFirstName} ${contactState.customLastName || ''}`.trim()
          : (nameFromQuery || 'در حال بارگذاری...');

        this.lazyUserFallback.set({
          name: contactName,
          phone: contactState?.contactUser?.phoneNumber,
          avatar: contactState?.contactUser?.avatar
        });
      } else {
        this.lazyUserFallback.set(null);
      }
    });
  }

  ngOnInit(): void {
    this.contactsService.getContacts().subscribe();
  }

  readonly chatPhotos = computed<string[]>(() => {
    const msgs = this.chatService.currentMessages() || [];
    const photos: string[] = [];

    for (const msg of msgs) {
      if (msg.media && Array.isArray(msg.media)) {
        for (const m of msg.media) {
          if (m.type?.toLowerCase().startsWith('image/') && m.url) {
            photos.push(m.url);
          }
        }
      }
    }
    return photos;
  });

  readonly chatVideos = computed<VideoItem[]>(() => {
    const msgs = this.chatService.currentMessages() || [];
    const videos: VideoItem[] = [];

    for (const msg of msgs) {
      if (msg.media && Array.isArray(msg.media)) {
        for (const m of msg.media) {
          if (m.type?.toLowerCase().startsWith('video/') && m.url) {
            videos.push({
              thumbnail: m.url,
              duration: '0:00'
            });
          }
        }
      }
    }
    return videos;
  });

  readonly chatFiles = computed<FileItem[]>(() => {
    const msgs = this.chatService.currentMessages() || [];
    const files: FileItem[] = [];

    for (const msg of msgs) {
      if (msg.media && Array.isArray(msg.media)) {
        for (const m of msg.media) {
          const type = m.type?.toLowerCase() || '';
          if (!type.startsWith('image/') && !type.startsWith('video/') && !type.startsWith('audio/') && m.url) {
            files.push({
              name: (m as any).name || m.fileName || m.url.split('/').pop() || 'Document',
              size: (m as any).size ? `${((m as any).size / 1024).toFixed(1)} KB` : ''
            });
          }
        }
      }
    }
    return files;
  });

  getWaveformBars(seed: string): number[] {
    if (this.waveformCache.has(seed)) {
      return this.waveformCache.get(seed)!;
    }
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash << 5) - hash + seed.charCodeAt(i);
      hash |= 0;
    }
    const bars = Array.from({ length: 32 }, (_, idx) => {
      const val = Math.abs(Math.sin(hash + idx * 0.65) * 0.7 + Math.cos(idx * 0.35) * 0.3);
      return Math.max(20, Math.min(100, Math.round(val * 100)));
    });
    this.waveformCache.set(seed, bars);
    return bars;
  }

  seekAudio(player: HTMLAudioElement, event: MouseEvent): void {
    event.stopPropagation();
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(event.clientX - rect.left, rect.width));
    const ratio = clickX / rect.width;
    if (player.duration && !isNaN(player.duration)) {
      player.currentTime = ratio * player.duration;
    }
  }

  cyclePlaybackRate(player: HTMLAudioElement, url: string, event: MouseEvent): void {
    event.stopPropagation();
    const rates = [1, 1.5, 2];
    const current = this.playbackRates()[url] || 1;
    const next = rates[(rates.indexOf(current) + 1) % rates.length];
    player.playbackRate = next;
    this.playbackRates.update(prev => ({ ...prev, [url]: next }));
  }

  getFileBadgeInfo(item: MessageMediaItem): { ext: string; colorClass: string } {
    const name = item.fileName || item.url || '';
    const ext = (name.split('.').pop() || item.type?.split('/')[1] || 'FILE').toUpperCase().slice(0, 4);

    if (ext.includes('PDF')) {
      return {
        ext: 'PDF',
        colorClass: 'bg-rose-500/15 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400 border-rose-500/20'
      };
    }
    if (['ZIP', 'RAR', '7Z', 'TAR'].includes(ext)) {
      return {
        ext,
        colorClass: 'bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400 border-amber-500/20'
      };
    }
    if (['DOC', 'DOCX', 'TXT'].includes(ext)) {
      return {
        ext,
        colorClass: 'bg-sky-500/15 text-sky-600 dark:bg-sky-500/20 dark:text-sky-400 border-sky-500/20'
      };
    }
    if (['XLS', 'XLSX', 'CSV'].includes(ext)) {
      return {
        ext,
        colorClass: 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400 border-emerald-500/20'
      };
    }
    return {
      ext,
      colorClass: 'bg-zinc-500/15 text-zinc-700 dark:bg-zinc-700/60 dark:text-zinc-300 border-zinc-500/20'
    };
  }

  getReplyMediaPreview(reply: MessageReply | any): { thumb?: string; label: string } | null {
    if (!reply?.media?.length) return null;
    const first = reply.media[0];
    const type = (first.type || '').toLowerCase();
    if (type.startsWith('image/')) return { thumb: first.url, label: 'Photo' };
    if (type.startsWith('video/')) return { label: 'Video' };
    if (type.startsWith('audio/')) return { label: 'Voice message' };
    return { label: first.fileName || 'File' };
  }

  openLightbox(item: MessageMediaItem, event: MouseEvent): void {
    event.stopPropagation();
    this.lightboxMedia.set(item);
  }

  closeLightbox(): void {
    this.lightboxMedia.set(null);
  }

  // --- Forward Message State ---
  isForwardModalOpen = signal(false);
  forwardingMessage = signal<Message | null>(null);
  forwardSearchQuery = signal('');
  selectedForwardTargets = signal<Set<string>>(new Set());
  isForwarding = signal(false);

  readonly filteredForwardContacts = computed<Contact[]>(() => {
    const query = this.forwardSearchQuery().trim().toLowerCase();
    const list = this.contactsService.contacts() || [];
    if (!query) return list;

    return list.filter((contact) => {
      const displayName = this.getContactDisplayName(contact).toLowerCase();
      const phone = (contact.contactUser?.phoneNumber || '').toLowerCase();
      return displayName.includes(query) || phone.includes(query);
    });
  });

  getContactDisplayName(contact: Contact): string {
    const customName = `${contact.customFirstName || ''} ${contact.customLastName || ''}`.trim();
    if (customName) return customName;

    const user = contact.contactUser;
    if (!user) return 'کاربر';

    const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim();
    return fullName || user.phoneNumber || 'کاربر';
  }

  getUserDisplayName(user?: MessageUserDetail | any | null, fallback = 'کاربر'): string {
    if (!user) return fallback;
    const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim();
    return fullName || user.username || user.phoneNumber || user.name || fallback;
  }

  getReplySenderName(reply: MessageReply | any | null | undefined): string {
    if (!reply) return 'Message';

    const replySenderId = String(
      reply.senderId?._id ||
      reply.senderId?.id ||
      reply.sender?._id ||
      reply.sender?.id ||
      reply.senderId ||
      ''
    );

    if (replySenderId && this.currentUserId && replySenderId === this.currentUserId) {
      return 'You';
    }

    if (reply.sender) {
      const name = this.getUserDisplayName(reply.sender);
      if (name && name !== 'کاربر') return name;
    }

    if (reply.senderName) {
      return reply.senderName;
    }

    const active = this.selectedUser();
    if (active && active.name && active.name !== 'Unknown') {
      return active.name;
    }

    return 'Message';
  }

  onScroll(event: Event): void {
    const el = event.target as HTMLElement;
    const threshold = 150;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;

    this.showScrollBottom.set(distanceFromBottom > threshold);
    this.isNearBottom = distanceFromBottom <= threshold;

    if (el.scrollTop <= 120) {
      this.loadOlderMessagesIfNeeded(el);
    }
  }

  private loadOlderMessagesIfNeeded(el: HTMLElement): void {
    const roomId = this.chatService.activeConversationId();
    if (!roomId) return;

    const pagination = this.chatService.getRoomPagination(roomId);
    if (pagination.isLoadingOlder || !pagination.hasMore) return;

    const currentMsgs = this.chatService.currentMessages();
    const oldestMsg = currentMsgs[0];
    const cursorId = oldestMsg?._id || oldestMsg?.id;
    if (!cursorId || String(cursorId).startsWith('temp_')) return;

    this.prevScrollHeight = el.scrollHeight;
    this.prevScrollTop = el.scrollTop;
    this.isPrependingOlder = true;

    this.chatService.loadMessages(roomId, {
      messageId: String(cursorId),
      limit: 20,
      prepend: true
    });
  }

  scrollToBottom(behavior: ScrollBehavior = 'smooth'): void {
    if (this.scrollContainer?.nativeElement) {
      this.scrollContainer.nativeElement.scrollTo({
        top: this.scrollContainer.nativeElement.scrollHeight,
        behavior
      });
      this.showScrollBottom.set(false);
      this.isNearBottom = true;
    }
  }

  ngAfterViewChecked(): void {
    const activeRoomId = this.chatService.activeConversationId();
    const roomChanged = String(activeRoomId) !== String(this.lastRoomId);
    if (roomChanged) {
      this.lastRoomId = activeRoomId;
      this.previousMessageCount = 0;
      this.isPrependingOlder = false;
      this.isNearBottom = true;
    }

    const el = this.scrollContainer?.nativeElement;
    const currentCount = this.chatService.currentMessages()?.length || 0;

    if (this.isPrependingOlder && el && currentCount !== this.previousMessageCount) {
      this.previousMessageCount = currentCount;
      this.isPrependingOlder = false;
      el.scrollTop = Math.max(0, el.scrollHeight - this.prevScrollHeight + this.prevScrollTop);
      return;
    }

    if (currentCount !== this.previousMessageCount) {
      this.previousMessageCount = currentCount;
      if (this.isNearBottom || roomChanged) {
        this.scrollToBottom(roomChanged ? 'auto' : 'auto');
      }
    }
  }

  openSearchDialog(): void {
    if (typeof (this.searchDialogComponent as any)?.open === 'function') {
      (this.searchDialogComponent as any).open();
      return;
    }
    const triggerBtn = this.searchDialogRef?.nativeElement.querySelector('button');
    triggerBtn?.click();
  }

  toggleAttachmentMenu(event: MouseEvent) {
    event.stopPropagation();
    this.isAttachmentOpen.update(v => !v);
    this.isEmojiOpen.set(false);
  }

  toggleEmojiMenu(event: MouseEvent) {
    event.stopPropagation();
    this.isEmojiOpen.update(v => !v);
    this.isAttachmentOpen.set(false);
  }

  onEmojiSelect(event: any) {
    const emoji = event?.detail?.unicode;
    if (!emoji) return;

    const inputEl = this.messageInputRef?.nativeElement;
    if (!inputEl) {
      this.messageText = (this.messageText || '') + emoji;
      return;
    }

    const current = this.messageText || '';
    const start = inputEl.selectionStart ?? current.length;
    const end = inputEl.selectionEnd ?? current.length;

    this.messageText = current.slice(0, start) + emoji + current.slice(end);

    requestAnimationFrame(() => {
      inputEl.focus();
      const cursorPos = start + emoji.length;
      inputEl.setSelectionRange(cursorPos, cursorPos);
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest('#attachment-wrapper')) {
      this.isAttachmentOpen.set(false);
    }
    if (!target.closest('#emoji-wrapper')) {
      this.isEmojiOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey() {
    if (this.lightboxMedia()) {
      this.closeLightbox();
    }
  }

  async send() {
    const content = this.messageText.trim();
    if (!content) return;

    try {
      let currentRoomId = this.chatService.activeConversationId();

      if (!currentRoomId && this.lazyUserId) {
        const roomResponse: any = await firstValueFrom(this.chatService.startDirectChat(this.lazyUserId));
        currentRoomId = roomResponse?.data?.roomId;

        if (currentRoomId) {
          this.chatService.setActiveConversation(currentRoomId);
        }
      }

      if (!currentRoomId) {
        console.error('Room ID is missing and could not be created.');
        return;
      }

      this.isNearBottom = true;
      this.chatService.sendMessage(content);
      this.messageText = '';

      setTimeout(() => this.scrollToBottom('smooth'), 50);

      this.router.navigate([], {
        queryParams: { id: currentRoomId },
        replaceUrl: true
      });

    } catch (error) {
      console.error('Error starting chat: ', error);
    }
  }

  async startRecording(): Promise<void> {
    try {
      this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });

      let mimeType = 'audio/webm';
      let extension = 'webm';

      if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
        mimeType = 'audio/webm;codecs=opus';
        extension = 'webm';
      } else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) {
        mimeType = 'audio/ogg;codecs=opus';
        extension = 'ogg';
      } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
        mimeType = 'audio/mp4';
        extension = 'mp4';
      }

      this.mediaRecorder = new MediaRecorder(this.audioStream, { mimeType });
      this.audioChunks = [];

      this.mediaRecorder.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) {
          this.audioChunks.push(e.data);
        }
      };

      this.mediaRecorder.onstop = async () => {
        const shouldSend = this.isRecording();
        const recordedChunks = [...this.audioChunks];

        this.cleanupRecordingResources();

        if (shouldSend && recordedChunks.length > 0) {
          const audioBlob = new Blob(recordedChunks, { type: mimeType });
          const audioFile = new File([audioBlob], `voice_${Date.now()}.${extension}`, {
            type: mimeType
          });

          await this.handleFileSend({
            files: [audioFile],
            caption: '',
            type: 'audio'
          });
        }
      };

      this.mediaRecorder.start(200);
      this.isRecording.set(true);
      this.startRecordingTimer();

    } catch (err) {
      console.error('Microphone access denied or recording failed:', err);
      this.cleanupRecordingResources();
    }
  }

  stopAndSendRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }

  cancelRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.isRecording.set(false);
      this.mediaRecorder.stop();
    } else {
      this.cleanupRecordingResources();
    }
  }

  private startRecordingTimer(): void {
    this.recordingStartTime = Date.now();
    this.recordingDuration.set('00:00');

    if (this.recordingTimer) {
      clearInterval(this.recordingTimer);
    }

    this.recordingTimer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.recordingStartTime) / 1000);
      const minutes = Math.floor(elapsed / 60).toString().padStart(2, '0');
      const seconds = (elapsed % 60).toString().padStart(2, '0');
      this.recordingDuration.set(`${minutes}:${seconds}`);
    }, 1000);
  }

  private cleanupRecordingResources(): void {
    if (this.recordingTimer) {
      clearInterval(this.recordingTimer);
      this.recordingTimer = null;
    }
    if (this.audioStream) {
      this.audioStream.getTracks().forEach(track => track.stop());
      this.audioStream = null;
    }
    this.isRecording.set(false);
    this.recordingDuration.set('00:00');
    this.audioChunks = [];
  }

  onReply(msg: Message) {
    this.chatService.setReplyTo(msg);
  }

  scrollToReplyMessage(replyMsgId: string | number, event: MouseEvent) {
    event.stopPropagation();
    const targetElement = document.getElementById(`msg-${replyMsgId}`);
    if (targetElement) {
      targetElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this.highlightedMessageId.set(replyMsgId);
      setTimeout(() => this.highlightedMessageId.set(null), 1500);
    }
  }

  onCopy(msg: Message) {
    if (msg.content) {
      navigator.clipboard.writeText(msg.content);
    }
  }

  onForward(msg: Message): void {
    this.openForwardModal(msg);
  }

  openForwardModal(msg: Message): void {
    this.forwardingMessage.set(msg);
    this.forwardSearchQuery.set('');
    this.selectedForwardTargets.set(new Set());
    this.isForwardModalOpen.set(true);
    this.contactsService.getContacts().subscribe();
  }

  closeForwardModal(): void {
    this.isForwardModalOpen.set(false);
    this.forwardingMessage.set(null);
    this.selectedForwardTargets.set(new Set());
    this.forwardSearchQuery.set('');
  }

  getForwardedSenderName(msg: Message | any): string {
    const fromUser = msg?.forwardedFromUser || msg?.forwardedFrom;
    if (!fromUser) return 'User';

    if (typeof fromUser === 'object') {
      const id = String(fromUser._id || fromUser.id || '');
      if (id && id === this.currentUserId) return 'You';
      return this.getUserDisplayName(fromUser, 'User');
    }

    const fromId = String(fromUser).trim();

    if (fromId === this.currentUserId) {
      return 'You';
    }

    const contacts = this.contactsService.contacts() || [];
    const found = contacts.find(
      c => String(c.contactUserId || c.contactUser?._id || (c.contactUser as any)?.id) === fromId
    );
    if (found) {
      return this.getContactDisplayName(found);
    }

    if (fromId === this.targetUserId()) {
      return this.selectedUser()?.name || 'User';
    }

    if (/^[a-f\d]{24}$/i.test(fromId)) {
      return 'User';
    }

    return fromId;
  }

  toggleForwardTarget(contactUserId: string): void {
    const next = new Set(this.selectedForwardTargets());
    if (next.has(contactUserId)) {
      next.delete(contactUserId);
    } else {
      next.add(contactUserId);
    }
    this.selectedForwardTargets.set(next);
  }

  isForwardTargetSelected(contactUserId: string): boolean {
    return this.selectedForwardTargets().has(contactUserId);
  }

  async confirmForward(): Promise<void> {
    const msg = this.forwardingMessage();
    const targetUserIds = Array.from(this.selectedForwardTargets());
    if (!msg || targetUserIds.length === 0 || this.isForwarding()) return;

    this.isForwarding.set(true);
    const previousRoomId = this.chatService.activeConversationId();

    try {
      const contentToSend = msg.content || '';
      const mediaToSend = msg.media?.length ? msg.media : undefined;
      const allContacts = this.contactsService.contacts();

      const rawForwarded = (msg as any).forwardedFromUser;
      const existingForwardedId = typeof rawForwarded === 'object'
        ? (rawForwarded?._id || rawForwarded?.id)
        : rawForwarded;

      const originalSenderId = String(
        existingForwardedId ||
        msg.sender?._id ||
        (msg.sender as any)?.id ||
        (msg as any).senderId?._id ||
        (msg as any).senderId ||
        (msg.isSender ? this.currentUserId : this.targetUserId()) ||
        ''
      );

      const originalMsgId = msg._id || msg.id;

      for (const contactUserId of targetUserIds) {
        const contactObj = allContacts.find(
          (c) => c.contactUserId === contactUserId || c.contactUser?._id === contactUserId
        );

        let targetRoomId = contactObj?.roomId;

        if (!targetRoomId) {
          const res = await firstValueFrom(this.contactsService.getOrCreateRoom(contactUserId));
          targetRoomId = res.data;
        }

        if (targetRoomId) {
          this.chatService.sendForwardedMessage(
            targetRoomId,
            contentToSend,
            mediaToSend,
            originalMsgId,
            originalSenderId
          );
        }
      }

      if (previousRoomId) {
        this.chatService.setActiveConversation(previousRoomId);
      }
      this.closeForwardModal();
    } catch (err) {
      console.error('Error forwarding message:', err);
    } finally {
      this.isForwarding.set(false);
    }
  }

  onPin(msg: Message) {
    console.log('Pin message:', msg);
  }

  onDelete(msg: Message) {
    console.log('Delete message:', msg);
  }

  onReaction(msg: Message, emoji: string) {
    const targetId = msg._id || msg.id;
    this.chatService.sendReaction(targetId, emoji);
  }

  getUserReaction(msg: Message): string | null {
    if (!msg.reactions || !Array.isArray(msg.reactions)) return null;
    const curId = this.currentUserId;
    if (!curId) return null;

    const found = msg.reactions.find(r => {
      const rUserId = String((r.userId as any)?._id || (r.userId as any)?.id || r.userId || '');
      return rUserId === curId;
    });

    return found ? found.emoji : null;
  }

  getReactionSummary(msg: Message): ReactionSummaryItemWithUsers[] {
    if (!msg.reactions || !Array.isArray(msg.reactions) || msg.reactions.length === 0) {
      return [];
    }

    const summaryMap = new Map<string, {
      count: number;
      hasCurrentUser: boolean;
      userProfiles: Array<{ name: string; avatar?: string }>;
    }>();

    const curId = this.currentUserId;

    for (const item of (msg.reactions as any[])) {
      const emoji = item.emoji;
      const itemUserId = String(item.userId?._id || item.userId?.id || item.userId || '');
      const isCurrent = !!curId && itemUserId === curId;

      let name = item.user ? this.getUserDisplayName(item.user) : (item.userName || null);
      let avatar = item.user?.photoUrl || item.user?.avatar;

      if (!name || !avatar) {
        if (isCurrent) {
          const me: any = this.authService.currentUser();
          name = name || 'You';
          avatar = avatar || me?.photoUrl || me?.avatar;
        } else {
          const active = this.selectedUser();
          name = name || active?.name;
          avatar = avatar || active?.avatar;
        }
      }

      const current = summaryMap.get(emoji) || { count: 0, hasCurrentUser: false, userProfiles: [] };
      current.count++;
      if (isCurrent) {
        current.hasCurrentUser = true;
      }

      if (current.userProfiles.length < 3) {
        current.userProfiles.push({
          name: name || 'User',
          avatar
        });
      }

      summaryMap.set(emoji, current);
    }

    return Array.from(summaryMap.entries()).map(([emoji, data]) => ({
      emoji,
      ...data
    }));
  }

  onBadgeClick(msg: Message, emoji: string, event: MouseEvent) {
    event.stopPropagation();
    this.onReaction(msg, emoji);
  }

  onEmojiWheel(event: WheelEvent): void {
    const container = event.currentTarget as HTMLElement;
    if (container) {
      event.preventDefault();
      container.scrollLeft += event.deltaY;
    }
  }

  onNotificationsToggled(isMuted: boolean) {
    const activeId = this.chatService.activeConversationId();
    if (!activeId) return;

    const durationMinutes = isMuted ? -1 : 0;

    this.chatService.muteRoom(activeId, durationMinutes).subscribe({
      next: () => {
        const current = this.chatService.activeConversation();
        if (current) {
          current.mutedUntil = isMuted ? new Date(8640000000000000).toISOString() : null;
        }
      },
      error: (err) => console.error('Error muting room: ', err)
    });
  }

  onGroupSelected(group: GroupItem): void {
    const targetRoomId = group?.id || (group as any)?._id;
    if (!targetRoomId) return;

    this.chatService.setActiveConversation(targetRoomId);
    this.router.navigate([], {
      queryParams: { id: targetRoomId },
      replaceUrl: true
    });
  }

  onDirectChatClicked() {
    console.log('Direct chat initiated from profile dialog');
  }

  openReactionsDetail(msgId: string | number, event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.showingReactionsForMsgId = msgId;
  }

  closeReactionsDetail(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.showingReactionsForMsgId = null;
  }

  scrollToMessage(message: Message) {
    const targetId = message?._id || message?.id;
    if (!targetId) return;

    setTimeout(() => {
      const element = document.getElementById(`msg-${targetId}`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        this.highlightedMessageId.set(targetId);
        setTimeout(() => this.highlightedMessageId.set(null), 1500);
      }
    }, 100);
  }

  onFilePicked(event: Event, type: 'media' | 'document' | 'audio' | 'camera') {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.uploadModal.open(input.files, type);
      input.value = '';
    }
  }

  async handleFileSend(payload: UploadPayload) {
    const { files, caption, type } = payload;
    if (!files || files.length === 0 || this.isUploadingMedia()) return;

    this.isUploadingMedia.set(true);

    try {
      let currentRoomId = this.chatService.activeConversationId();
      if (!currentRoomId && this.lazyUserId) {
        const roomResponse: any = await firstValueFrom(this.chatService.startDirectChat(this.lazyUserId));
        currentRoomId = roomResponse?.data?.roomId;
        if (currentRoomId) {
          this.chatService.setActiveConversation(currentRoomId);
        }
      }

      if (!currentRoomId) {
        console.error('Room ID is missing and could not be created.');
        return;
      }

      const uploadPromises = files.map(async (file) => {
        const response: MediaUploadResponse = await firstValueFrom(this.mediaService.upload(file));
        const mediaEntity = response.data;

        const mediaItem: MessageMediaItem = {
          mediaId: mediaEntity._id || mediaEntity.id || crypto.randomUUID(),
          url: `http://localhost:3001${mediaEntity.url}`,
          type: mediaEntity.mimeType || file.type || (type === 'document' ? 'application/octet-stream' : 'application/file'),
          fileName: mediaEntity.originalName
        };

        return mediaItem;
      });

      const mediaList: MessageMediaItem[] = await Promise.all(uploadPromises);

      this.isNearBottom = true;
      this.chatService.sendMessage(caption || '', mediaList);

      setTimeout(() => this.scrollToBottom('smooth'), 60);

      if (this.lazyUserId && currentRoomId) {
        this.router.navigate([], {
          queryParams: { id: currentRoomId },
          replaceUrl: true
        });
      }

    } catch (err) {
      console.error('Error uploading or sending media files:', err);
    } finally {
      this.isUploadingMedia.set(false);
    }
  }

  async handleStartCall(peer: CallPeer, isVideo: boolean) {
    await this.callService.startCall(
      peer,
      isVideo,
      'ws://localhost:7880',
      'test-token'
    );

    this.router.navigate(['/call', peer.id]);
  }

  goBack() {
    this.chatService.activeConversationId.set(null);
    this.router.navigate(['/chat'], {
      queryParams: {}
    });
  }

  getMediaGridClass(totalVisual: number, idx: number): string {
    switch (totalVisual) {
      case 1:
        return 'col-span-6 aspect-video max-h-72';
      case 2:
        return 'col-span-3 aspect-square max-h-52';
      case 3:
        return idx === 0
          ? 'col-span-6 aspect-video max-h-56'
          : 'col-span-3 aspect-square max-h-44';
      case 4:
        return 'col-span-3 aspect-square max-h-44';
      case 5:
        return idx < 3
          ? 'col-span-2 aspect-square max-h-36'
          : 'col-span-3 aspect-video max-h-40';
      default:
        return idx < 2
          ? 'col-span-3 aspect-square max-h-40'
          : 'col-span-2 aspect-square max-h-36';
    }
  }

  getVisualMedia(media: MessageMediaItem[] | any[] | undefined | null): MessageMediaItem[] {
    if (!media) return [];
    return media.filter(m => m.type?.toLowerCase().startsWith('image/') || m.type?.toLowerCase().startsWith('video/'));
  }

  getAudioMedia(media: MessageMediaItem[] | any[] | undefined | null): MessageMediaItem[] {
    if (!media) return [];
    return media.filter(m => m.type?.toLowerCase().startsWith('audio/'));
  }

  getDocumentMedia(media: MessageMediaItem[] | any[] | undefined | null): MessageMediaItem[] {
    if (!media) return [];
    return media.filter(m => {
      const t = m.type?.toLowerCase() || '';
      return !t.startsWith('image/') && !t.startsWith('video/') && !t.startsWith('audio/');
    });
  }

  isImageMedia(item: MessageMediaItem | any): boolean {
    return !!item?.type?.toLowerCase().startsWith('image/');
  }

  isVideoMedia(item: MessageMediaItem | any): boolean {
    return !!item?.type?.toLowerCase().startsWith('video/');
  }

  ngOnDestroy(): void {
    this.cleanupRecordingResources();
  }
}