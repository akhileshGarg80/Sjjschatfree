import {
  ArrowLeft,
  ArrowUp,
  Bell,
  BellOff,
  Bookmark,
  Camera,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Languages,
  ListChecks,
  Loader2,
  Lock,
  LogOut,
  Mic,
  MoreHorizontal,
  MoreVertical,
  PanelRight,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent,
} from 'react';
import type { ChatThread, ChecklistItem, ImageSource, PeerConnectionState } from '../types';
import {
  formatMessageTime,
  getAvatarGradient,
  getInitials,
  isRequestThread,
  isSelfChat,
} from '../utils/chatStorage';
import { getLanguageByCode, isRtlLanguage } from '../utils/languages';
import { formatCountdownRemaining, formatDurationLabel } from '../utils/mediaPrivacy';
import {
  buildTranscriptFromResults,
  formatVoiceDuration,
  getSpeechRecognitionCtor,
  isAndroidDevice,
  mergeSegment,
  type SpeechRecognitionLike,
} from '../utils/speechInput';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ChecklistComposerModal } from './ChecklistComposerModal';
import { LanguagePicker } from './LanguagePicker';

interface ChatRoomViewProps {
  thread: ChatThread;
  myLanguage: string | null;
  viewerLabel?: string;
  connectionState: PeerConnectionState;
  isTyping: boolean;
  errorHint?: string;
  isInstalled: boolean;
  isGuestLocked: boolean;
  autoSaveImages: boolean;
  notificationsOn: boolean;
  hideDeleteIcons?: boolean;
  embedded?: boolean;
  desktopDetailsOpen?: boolean;
  openImageRequestId?: string | null;
  innerBackRef?: MutableRefObject<(() => boolean) | null>;
  onToggleDesktopDetails?: () => void;
  onConsumeOpenImageRequest?: () => void;
  onToggleAutoSaveImages: (enabled: boolean) => void;
  onToggleNotifications: () => void | Promise<void>;
  onToggleHideDelete?: () => void;
  onSelectLanguage: (code: string) => void;
  onRetryTranslate: (messageId: string) => void;
  onBack: () => void;
  onLeaveAndErase: () => void;
  onReconnect: () => void;
  onSendMessage: (text: string) => void;
  onSendList: (title: string, items: ChecklistItem[]) => void;
  onToggleListItem: (messageId: string, itemId: string) => void;
  onSendImages: (files: File[], source?: ImageSource) => void | Promise<void>;
  onSaveImage: (messageId: string) => Promise<boolean>;
  onViewImage: (messageId: string) => void;
  onTypingChange: (active: boolean) => void;
  onDeleteMessage: (messageId: string, forEveryone: boolean) => void;
  onClearMessages: (forBoth: boolean) => void;
  onRequestInstall: () => void;
}

export function ChatRoomView({
  thread,
  myLanguage,
  viewerLabel,
  connectionState,
  isTyping,
  errorHint,
  isInstalled,
  isGuestLocked,
  autoSaveImages,
  notificationsOn,
  hideDeleteIcons = false,
  embedded = false,
  desktopDetailsOpen = false,
  openImageRequestId,
  innerBackRef,
  onToggleDesktopDetails,
  onConsumeOpenImageRequest,
  onToggleAutoSaveImages,
  onToggleNotifications,
  onToggleHideDelete,
  onSelectLanguage,
  onRetryTranslate,
  onBack,
  onLeaveAndErase,
  onReconnect,
  onSendMessage,
  onSendList,
  onToggleListItem,
  onSendImages,
  onSaveImage,
  onViewImage,
  onTypingChange,
  onDeleteMessage,
  onClearMessages,
  onRequestInstall,
}: ChatRoomViewProps) {
  const [draft, setDraft] = useState('');
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [mediaMenuOpen, setMediaMenuOpen] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showLangModal, setShowLangModal] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'clear' | 'leave' | null>(null);
  const [slowConnect, setSlowConnect] = useState(false);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [viewportBox, setViewportBox] = useState<{ height: number; top: number } | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [privacyShielded, setPrivacyShielded] = useState(false);

  // Hold-to-speak live voice box state (placed above input box, never opens keyboard)
  const [voicePhase, setVoicePhase] = useState<'idle' | 'listening' | 'cancelling' | 'finishing'>('idle');
  const [voiceDraft, setVoiceDraft] = useState('');
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const mediaMenuRef = useRef<HTMLDivElement | null>(null);
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    mode: 'pending' | 'horizontal' | 'vertical';
  } | null>(null);

  // Keyboard persistence & WhatsApp-style Back dismissal tracking
  const keyboardFocusActiveRef = useRef(false);
  const sendingKeepFocusRef = useRef(false);
  const baseViewportHeightRef = useRef(
    typeof window !== 'undefined'
      ? window.visualViewport?.height ?? window.innerHeight
      : 0
  );
  const sawViewportShrinkRef = useRef(false);

  // Voice hold refs
  const voiceHoldActiveRef = useRef(false);
  const voiceCancelledRef = useRef(false);
  const voiceStartTsRef = useRef(0);
  const voiceStartXRef = useRef(0);
  const voicePointerIdRef = useRef<number | null>(null);
  const voiceRecRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceSessionIdRef = useRef(0);
  const voiceAccRef = useRef('');
  const voiceSegRef = useRef('');
  const voiceFlushTimerRef = useRef<number | null>(null);
  const voiceNoticeTimerRef = useRef<number | null>(null);
  const needsLanguageRef = useRef(false);

  const isSelf = isSelfChat(thread.peerId);
  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting' || connectionState === 'idle';
  const myLangOption = getLanguageByCode(myLanguage);
  const peerLangOption = getLanguageByCode(thread.peerLang);
  const targetIsRtl = isRtlLanguage(myLanguage);
  const needsLanguage = !isSelf && !myLangOption;
  needsLanguageRef.current = needsLanguage;

  const selectedMsg = useMemo(
    () => (selectedMsgId ? thread.messages.find((m) => m.id === selectedMsgId) ?? null : null),
    [selectedMsgId, thread.messages]
  );

  const imageMessages = useMemo(
    () => thread.messages.filter((m) => m.kind === 'image'),
    [thread.messages]
  );

  const lightboxIndex = useMemo(
    () => (lightboxId ? imageMessages.findIndex((m) => m.id === lightboxId) : -1),
    [imageMessages, lightboxId]
  );
  const lightboxMsg = lightboxIndex >= 0 ? imageMessages[lightboxIndex] : null;
  const hasTimedImages = useMemo(
    () => thread.messages.some((m) => m.sender === 'me' && typeof m.expiresAt === 'number'),
    [thread.messages]
  );

  const openImageLightbox = useCallback(
    (messageId: string) => {
      onViewImage(messageId);
      setPrivacyShielded(false);
      setLightboxId(messageId);
    },
    [onViewImage]
  );

  useEffect(() => {
    if (!openImageRequestId) return;
    openImageLightbox(openImageRequestId);
    onConsumeOpenImageRequest?.();
  }, [openImageRequestId, openImageLightbox, onConsumeOpenImageRequest]);

  const scrollMessagesToBottom = useCallback((smooth = true) => {
    const el = mainRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (!needsLanguage) {
      scrollMessagesToBottom(true);
    }
  }, [thread.messages.length, isTyping, needsLanguage, scrollMessagesToBottom]);

  // Reset "show original" toggles cleanly whenever target language switches.
  useEffect(() => {
    setRevealedIds({});
  }, [myLanguage]);

  useEffect(() => {
    if (hideDeleteIcons && confirmAction) {
      setConfirmAction(null);
    }
  }, [hideDeleteIcons, confirmAction]);

  // Show gentle retry option if handshake takes longer than 7 seconds.
  useEffect(() => {
    if (!isConnecting) {
      setSlowConnect(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowConnect(true), 7000);
    return () => window.clearTimeout(timer);
  }, [isConnecting]);

  // Close overflow menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  // Close composer media picker menu on outside click or Escape.
  useEffect(() => {
    if (!mediaMenuOpen) return;
    const handlePointer = (e: MouseEvent) => {
      if (mediaMenuRef.current && !mediaMenuRef.current.contains(e.target as Node)) {
        setMediaMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setMediaMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [mediaMenuOpen]);

  // Tick live 1-second clock only while timed photos are counting down
  useEffect(() => {
    if (!hasTimedImages) return;
    setNowTs(Date.now());
    const id = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTimedImages]);

  // Screenshot & capture shield while viewing a protected peer photo in the lightbox
  const isProtectedLightbox = Boolean(
    lightboxMsg && lightboxMsg.sender === 'peer' && lightboxMsg.protectScreenshot !== false
  );
  useEffect(() => {
    if (!isProtectedLightbox) {
      setPrivacyShielded(false);
      return;
    }
    const triggerShield = () => setPrivacyShielded(true);
    const onVisibility = () => {
      if (document.hidden) triggerShield();
    };
    const onCaptureKey = (e: globalThis.KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && ['s', 'p', 'u'].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['3', '4', '5', 's', 'i', 'j', 'c'].includes(key))
      ) {
        e.preventDefault();
        triggerShield();
      }
    };
    window.addEventListener('blur', triggerShield);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('keydown', onCaptureKey);
    return () => {
      window.removeEventListener('blur', triggerShield);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('keydown', onCaptureKey);
    };
  }, [isProtectedLightbox]);

  // Keyboard navigation in fullscreen lightbox
  useEffect(() => {
    if (!lightboxMsg) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxId(null);
      } else if (e.key === 'ArrowLeft' && lightboxIndex > 0) {
        openImageLightbox(imageMessages[lightboxIndex - 1].id);
      } else if (e.key === 'ArrowRight' && lightboxIndex < imageMessages.length - 1) {
        openImageLightbox(imageMessages[lightboxIndex + 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxMsg, lightboxIndex, imageMessages, openImageLightbox]);

  // Track visualViewport so chat header + input composer remain pinned above the keyboard on mobile
  useEffect(() => {
    if (embedded) {
      setViewportBox(null);
      return;
    }
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    baseViewportHeightRef.current = Math.max(baseViewportHeightRef.current, vv.height);

    const syncViewport = () => {
      if (vv.height > baseViewportHeightRef.current) {
        baseViewportHeightRef.current = vv.height;
      }
      const isOpen = baseViewportHeightRef.current - vv.height > 110;
      if (isOpen) {
        setViewportBox({ height: Math.round(vv.height), top: Math.round(vv.offsetTop) });
        sawViewportShrinkRef.current = true;
        if (!needsLanguageRef.current) {
          window.requestAnimationFrame(() => scrollMessagesToBottom(false));
        }
      } else {
        setViewportBox(null);
        if (sawViewportShrinkRef.current) {
          // OS closed the keyboard (e.g. Android native Back press) -> blur textarea cleanly
          sawViewportShrinkRef.current = false;
          if (!sendingKeepFocusRef.current) {
            keyboardFocusActiveRef.current = false;
            if (document.activeElement === textareaRef.current) {
              textareaRef.current?.blur();
            }
          }
        }
      }
    };

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [embedded, scrollMessagesToBottom]);

  // Voice recording elapsed timer
  useEffect(() => {
    if (voicePhase !== 'listening' && voicePhase !== 'cancelling') {
      if (voicePhase === 'idle') setVoiceSeconds(0);
      return;
    }
    const started = Date.now();
    setVoiceSeconds(0);
    const id = window.setInterval(() => {
      setVoiceSeconds(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [voicePhase]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (voiceFlushTimerRef.current) window.clearTimeout(voiceFlushTimerRef.current);
      if (voiceNoticeTimerRef.current) window.clearTimeout(voiceNoticeTimerRef.current);
      voiceSessionIdRef.current += 1;
      try {
        voiceRecRef.current?.abort();
      } catch {
        // Ignore unmount cleanup error
      }
    };
  }, []);

  // Let mobile hardware Back close inner overlays/menus OR active keyboard before leaving the chat room.
  useEffect(() => {
    if (!innerBackRef) return;
    innerBackRef.current = () => {
      if (showChecklistModal) {
        setShowChecklistModal(false);
        return true;
      }
      if (showCameraModal) {
        setShowCameraModal(false);
        return true;
      }
      if (mediaMenuOpen) {
        setMediaMenuOpen(false);
        return true;
      }
      if (lightboxId) {
        setLightboxId(null);
        return true;
      }
      if (confirmAction) {
        setConfirmAction(null);
        return true;
      }
      if (showLangModal) {
        setShowLangModal(false);
        return true;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (selectedMsgId) {
        setSelectedMsgId(null);
        return true;
      }
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      const visualOpen = vv ? baseViewportHeightRef.current - vv.height > 110 : false;
      if (keyboardFocusActiveRef.current || visualOpen || document.activeElement === textareaRef.current) {
        keyboardFocusActiveRef.current = false;
        sawViewportShrinkRef.current = false;
        textareaRef.current?.blur();
        return true;
      }
      return false;
    };
    return () => {
      innerBackRef.current = null;
    };
  }, [innerBackRef, showChecklistModal, showCameraModal, mediaMenuOpen, lightboxId, confirmAction, showLangModal, menuOpen, selectedMsgId]);

  const showTempVoiceNotice = useCallback((msg: string) => {
    setVoiceNotice(msg);
    if (voiceNoticeTimerRef.current) window.clearTimeout(voiceNoticeTimerRef.current);
    voiceNoticeTimerRef.current = window.setTimeout(() => {
      setVoiceNotice(null);
    }, 2800);
  }, []);

  const finalizeVoiceHold = useCallback(
    (discard: boolean, abortActiveRec = false) => {
      if (voiceFlushTimerRef.current) {
        window.clearTimeout(voiceFlushTimerRef.current);
        voiceFlushTimerRef.current = null;
      }
      const rec = voiceRecRef.current;
      voiceRecRef.current = null;
      voiceSessionIdRef.current += 1;

      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        if (abortActiveRec) {
          try {
            rec.abort();
          } catch {
            // Ignore abort race errors
          }
        }
      }

      const finalText = mergeSegment(voiceAccRef.current, voiceSegRef.current).trim();
      const heldDurationMs = Date.now() - voiceStartTsRef.current;

      voiceHoldActiveRef.current = false;
      voiceCancelledRef.current = false;
      voicePointerIdRef.current = null;
      voiceAccRef.current = '';
      voiceSegRef.current = '';
      setVoiceDraft('');
      setVoicePhase('idle');

      if (!discard && finalText && !needsLanguageRef.current) {
        onSendMessage(finalText);
      } else if (!discard && heldDurationMs < 240 && !finalText) {
        showTempVoiceNotice('Hold mic button while speaking, then release to send.');
      }
    },
    [onSendMessage, showTempVoiceNotice]
  );

  const startVoiceSegment = useCallback(
    (speechCode: string) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        voiceHoldActiveRef.current = false;
        setVoicePhase('idle');
        showTempVoiceNotice('Voice typing works in Chrome, Edge, or Safari.');
        return;
      }

      const sessionId = ++voiceSessionIdRef.current;
      const rec = new Ctor();
      rec.lang = speechCode;
      // Android Chrome stalls or duplicates interim results with continuous=true; single-utterance mode streams live.
      rec.continuous = !isAndroidDevice();
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      voiceSegRef.current = '';

      rec.onresult = (event) => {
        if (voiceSessionIdRef.current !== sessionId) return;
        const combined = buildTranscriptFromResults(event.results);
        voiceSegRef.current = combined;
        setVoiceDraft(mergeSegment(voiceAccRef.current, combined));
      };

      rec.onerror = (event) => {
        if (voiceSessionIdRef.current !== sessionId) return;
        if (event.error === 'aborted') return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          finalizeVoiceHold(true, true);
          showTempVoiceNotice('Microphone permission blocked. Allow mic access in browser settings.');
        } else if (event.error === 'audio-capture') {
          finalizeVoiceHold(true, true);
          showTempVoiceNotice('No microphone detected on this device.');
        } else if (event.error === 'network') {
          finalizeVoiceHold(true, true);
          showTempVoiceNotice('Internet connection is required for voice typing.');
        }
      };

      rec.onend = () => {
        if (voiceSessionIdRef.current !== sessionId) return;
        voiceRecRef.current = null;
        if (voiceSegRef.current) {
          voiceAccRef.current = mergeSegment(voiceAccRef.current, voiceSegRef.current);
          voiceSegRef.current = '';
          setVoiceDraft(voiceAccRef.current);
        }

        // If user is STILL holding down the mic, seamlessly continue in a new recognition turn
        if (voiceHoldActiveRef.current && !voiceCancelledRef.current) {
          startVoiceSegment(speechCode);
          return;
        }

        // Recognition already ended naturally -> no abort needed
        finalizeVoiceHold(voiceCancelledRef.current, false);
      };

      voiceRecRef.current = rec;
      try {
        rec.start();
      } catch {
        finalizeVoiceHold(true, true);
        showTempVoiceNotice('Could not start microphone. Hold and try again.');
      }
    },
    [finalizeVoiceHold, showTempVoiceNotice]
  );

  const releaseVoiceHold = useCallback(() => {
    if (!voiceHoldActiveRef.current) return;
    voiceHoldActiveRef.current = false;

    if (voiceCancelledRef.current) {
      finalizeVoiceHold(true, true);
      return;
    }

    const rec = voiceRecRef.current;
    if (!rec) {
      finalizeVoiceHold(false, false);
      return;
    }

    setVoicePhase('finishing');
    try {
      rec.stop();
    } catch {
      finalizeVoiceHold(false, false);
      return;
    }

    // Safety fallback if browser fails to emit onend shortly after stop()
    if (voiceFlushTimerRef.current) window.clearTimeout(voiceFlushTimerRef.current);
    voiceFlushTimerRef.current = window.setTimeout(() => {
      finalizeVoiceHold(false, false);
    }, 520);
  }, [finalizeVoiceHold]);

  const updateVoiceCancelDrag = useCallback((clientX: number) => {
    if (!voiceHoldActiveRef.current) return;
    const dx = clientX - voiceStartXRef.current;
    const shouldCancel = dx < -85;
    if (shouldCancel !== voiceCancelledRef.current) {
      voiceCancelledRef.current = shouldCancel;
      setVoicePhase(shouldCancel ? 'cancelling' : 'listening');
    }
  }, []);

  useEffect(() => {
    if (voicePhase !== 'listening' && voicePhase !== 'cancelling') return;

    const handleGlobalMove = (e: PointerEvent) => {
      updateVoiceCancelDrag(e.clientX);
    };

    const handleGlobalUp = () => {
      releaseVoiceHold();
    };

    window.addEventListener('pointermove', handleGlobalMove);
    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    return () => {
      window.removeEventListener('pointermove', handleGlobalMove);
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
    };
  }, [voicePhase, releaseVoiceHold, updateVoiceCancelDrag]);

  const handleMicPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (needsLanguage || !myLangOption || showLangModal || lightboxId || confirmAction) return;

    // Never activate keyboard when using mic: blur textarea if currently focused
    if (document.activeElement === textareaRef.current || keyboardFocusActiveRef.current) {
      keyboardFocusActiveRef.current = false;
      textareaRef.current?.blur();
    }

    if (!getSpeechRecognitionCtor()) {
      showTempVoiceNotice('Voice typing is supported in Chrome, Edge, or Safari.');
      return;
    }

    if (voiceHoldActiveRef.current) return;

    if (voiceFlushTimerRef.current) {
      window.clearTimeout(voiceFlushTimerRef.current);
      voiceFlushTimerRef.current = null;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      voicePointerIdRef.current = e.pointerId;
    } catch {
      voicePointerIdRef.current = null;
    }

    setVoiceNotice(null);
    voiceHoldActiveRef.current = true;
    voiceCancelledRef.current = false;
    voiceStartTsRef.current = Date.now();
    voiceStartXRef.current = e.clientX;
    voiceAccRef.current = '';
    voiceSegRef.current = '';
    setVoiceDraft('');
    setVoicePhase('listening');

    // Start recognition synchronously within pointerdown so browsers preserve user gesture & stream live immediately
    startVoiceSegment(myLangOption.speechCode);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (embedded || isGuestLocked || lightboxMsg || showLangModal || confirmAction || showCameraModal || voicePhase !== 'idle') {
      return;
    }
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('textarea, input, button, [role="menu"]')) return;
    const t = e.touches[0];
    swipeRef.current = { startX: t.clientX, startY: t.clientY, mode: 'pending' };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const s = swipeRef.current;
    if (!s || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;
    if (s.mode === 'pending') {
      if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) {
        s.mode = 'vertical';
        return;
      }
      if (Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        s.mode = 'horizontal';
      }
    }
    if (s.mode === 'horizontal') {
      const clamped = Math.max(-130, Math.min(130, dx * 0.65));
      setSwipeOffsetX(clamped);
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s) {
      setSwipeOffsetX(0);
      return;
    }
    const t = e.changedTouches[0];
    const dx = t ? t.clientX - s.startX : 0;
    const shouldBack = s.mode === 'horizontal' && Math.abs(dx) >= 72;
    setSwipeOffsetX(0);
    if (shouldBack) {
      keyboardFocusActiveRef.current = false;
      textareaRef.current?.blur();
      onBack();
    }
  };

  const handleLanguagePick = (code: string) => {
    onSelectLanguage(code);
    setShowLangModal(false);
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 60);
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
    }
    if (isConnected) {
      onTypingChange(value.trim().length > 0);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (value.trim().length > 0) {
        typingTimeoutRef.current = window.setTimeout(() => {
          onTypingChange(false);
        }, 2000);
      }
    }
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed || needsLanguage) return;

    const shouldKeepKeyboard =
      keyboardFocusActiveRef.current || document.activeElement === textareaRef.current;
    sendingKeepFocusRef.current = shouldKeepKeyboard;

    onSendMessage(trimmed);
    setDraft('');
    onTypingChange(false);
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      if (shouldKeepKeyboard) {
        textareaRef.current.focus({ preventScroll: true });
      }
    }
    window.requestAnimationFrame(() => {
      scrollMessagesToBottom(true);
      if (shouldKeepKeyboard && textareaRef.current && document.activeElement !== textareaRef.current) {
        textareaRef.current.focus({ preventScroll: true });
      }
      sendingKeepFocusRef.current = false;
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    } else if (e.key === 'Escape') {
      keyboardFocusActiveRef.current = false;
      textareaRef.current?.blur();
    }
  };

  const handlePickFiles = (files: FileList | File[] | null) => {
    if (!files || needsLanguage) return;
    const list = Array.from(files).filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)
    );
    if (list.length > 0) {
      void onSendImages(list, 'gallery');
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (!items || items.length === 0 || needsLanguage) return;
    const imgs = Array.from(items).filter((f) => f.type.startsWith('image/'));
    if (imgs.length > 0) {
      if (!e.clipboardData.getData('text')) {
        e.preventDefault();
      }
      void onSendImages(imgs, 'gallery');
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (needsLanguage) return;
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      if (!isDraggingFiles) setIsDraggingFiles(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (needsLanguage) return;
    handlePickFiles(e.dataTransfer?.files ?? null);
  };

  const handleTriggerSaveImage = async (messageId: string) => {
    setSavingId(messageId);
    try {
      await onSaveImage(messageId);
    } finally {
      setSavingId((prev) => (prev === messageId ? null : prev));
    }
  };

  const handleCopyMessage = async (id: string, textToCopy: string) => {
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId(null);
        setSelectedMsgId(null);
      }, 900);
    } catch {
      setSelectedMsgId(null);
    }
  };

  const subtitle = isSelf
    ? isInstalled
      ? 'Personal notes, lists & photos · Saved locally'
      : 'Personal workspace · Notes, lists & photos'
    : isTyping
      ? 'Typing…'
      : isConnected
        ? peerLangOption
          ? `Connected · ${peerLangOption.name}`
          : isInstalled
            ? 'Connected · Saved locally'
            : 'Connected · Clears on exit'
        : isConnecting
          ? 'Connecting…'
          : 'Offline · Queues for delivery';

  const selectedRaw = selectedMsg ? selectedMsg.rawText || selectedMsg.text : '';
  const selectedHasDiff =
    Boolean(selectedMsg) &&
    selectedMsg?.kind !== 'image' &&
    selectedMsg?.kind !== 'list' &&
    selectedRaw.trim() !== (selectedMsg?.text ?? '').trim();
  const selectedShowingOriginal = selectedMsg ? Boolean(revealedIds[selectedMsg.id]) : false;

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        swipeRef.current = null;
        setSwipeOffsetX(0);
      }}
      style={{
        backgroundColor: 'var(--app-bg)',
        color: 'var(--app-text)',
        ...(!embedded && viewportBox
          ? {
              top: `${viewportBox.top}px`,
              height: `${viewportBox.height}px`,
              bottom: 'auto',
            }
          : undefined),
        transform: !embedded && swipeOffsetX ? `translateX(${swipeOffsetX}px)` : undefined,
        transition: !embedded && swipeOffsetX ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      className={
        embedded
          ? 'relative flex h-full w-full min-w-0 flex-col overflow-hidden'
          : `fixed left-0 right-0 z-30 flex flex-col ${viewportBox ? '' : 'inset-y-0'}`
      }
    >
      {/* Compact Top Bar — explicit z-50 above main message list so 3-dot dropdown always stays in front */}
      <header
        style={{
          backgroundColor: 'var(--app-header)',
          borderColor: 'var(--app-border)',
        }}
        className="pt-safe relative z-50 shrink-0 border-b backdrop-blur-md"
      >
        <div
          className={`flex items-center justify-between gap-2 px-3 sm:px-6 ${
            embedded ? 'h-[64px] w-full' : 'mx-auto h-14 w-full max-w-3xl'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {!isGuestLocked && !embedded && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-gradient-to-br text-xs font-semibold text-white ${
                isSelf
                  ? 'from-violet-600 via-fuchsia-600 to-amber-500'
                  : getAvatarGradient(thread.peerId)
              } ${isGuestLocked && !embedded ? 'ml-1.5' : ''}`}
            >
              {isSelf ? (
                <Bookmark className="h-4 w-4" aria-hidden="true" />
              ) : (
                getInitials(thread.peerName)
              )}
            </div>

            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold leading-tight">
                <span className="truncate">{thread.peerName}</span>
                {!isSelf && notificationsOn && (
                  <Bell
                    className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-400"
                    aria-label="Notifications on for this chat"
                  />
                )}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[var(--app-text-muted)]">
                <span
                  aria-hidden="true"
                  className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                    isSelf || isConnected
                      ? 'bg-emerald-500'
                      : isConnecting
                        ? 'bg-amber-400'
                        : 'bg-zinc-400'
                  }`}
                />
                <span className="truncate">{subtitle}</span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isSelf && myLangOption && (
              <button
                type="button"
                onClick={() => setShowLangModal(true)}
                aria-label={`Change language, currently ${myLangOption.name}`}
                style={{
                  backgroundColor: 'var(--app-surface-2)',
                  borderColor: 'var(--app-border)',
                }}
                className="flex min-h-[40px] max-w-[120px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                <Languages className="h-3.5 w-3.5 shrink-0 text-violet-500 dark:text-violet-300" aria-hidden="true" />
                <span className="truncate">{myLangOption.nativeName}</span>
              </button>
            )}

            {!isInstalled && !embedded && (
              <button
                type="button"
                onClick={onRequestInstall}
                aria-label="Install app"
                style={{
                  backgroundColor: 'var(--app-bubble-me)',
                  borderColor: 'var(--app-bubble-me-border)',
                }}
                className={`min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-opacity hover:opacity-90 whitespace-nowrap ${
                  myLangOption ? 'hidden sm:flex' : 'flex'
                }`}
              >
                <Download className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                Save app
              </button>
            )}

            {embedded && onToggleDesktopDetails && (
              <button
                type="button"
                onClick={onToggleDesktopDetails}
                aria-label={desktopDetailsOpen ? 'Hide chat details' : 'Show chat details'}
                aria-pressed={desktopDetailsOpen}
                style={
                  desktopDetailsOpen
                    ? {
                        backgroundColor: 'var(--app-bubble-me)',
                        borderColor: 'var(--app-bubble-me-border)',
                      }
                    : {
                        backgroundColor: 'var(--app-surface-2)',
                        borderColor: 'var(--app-border)',
                      }
                }
                className="flex h-10 w-10 items-center justify-center rounded-xl border text-[var(--app-text)] transition-colors hover:border-violet-400/50"
              >
                <PanelRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <div ref={menuRef} className="relative z-50">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Chat options"
                aria-expanded={menuOpen}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
              >
                <MoreVertical className="h-5 w-5" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  style={{
                    backgroundColor: 'var(--app-surface)',
                    borderColor: 'var(--app-border)',
                    color: 'var(--app-text)',
                  }}
                  className="absolute right-0 top-12 z-[60] w-56 overflow-hidden rounded-2xl border py-1.5 shadow-2xl shadow-black/40"
                >
                  {!isSelf && myLangOption && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setShowLangModal(true);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <Languages className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                      Language ({myLangOption.name})
                    </button>
                  )}

                  {!isSelf && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void onToggleNotifications();
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <span className="flex items-center gap-2.5">
                        {notificationsOn ? (
                          <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : (
                          <BellOff className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                        )}
                        Notifications
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          notificationsOn
                            ? 'text-emerald-600 dark:text-emerald-300'
                            : 'text-[var(--app-text-muted)]'
                        }`}
                      >
                        {notificationsOn ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}

                  {!isSelf && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onToggleAutoSaveImages(!autoSaveImages);
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <span className="flex items-center gap-2.5">
                        <Download className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                        Auto-save gallery
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          autoSaveImages
                            ? 'text-teal-600 dark:text-teal-300'
                            : 'text-[var(--app-text-muted)]'
                        }`}
                      >
                        {autoSaveImages ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}

                  {onToggleHideDelete && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onToggleHideDelete();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <span className="flex items-center gap-2.5">
                        <ShieldCheck
                          className={`h-4 w-4 ${
                            hideDeleteIcons
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-[var(--app-text-muted)]'
                          }`}
                          aria-hidden="true"
                        />
                        Hide delete
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          hideDeleteIcons
                            ? 'text-emerald-600 dark:text-emerald-300'
                            : 'text-[var(--app-text-muted)]'
                        }`}
                      >
                        {hideDeleteIcons ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}

                  {!isSelf && !isConnected && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onReconnect();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <RefreshCw className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                      Reconnect
                    </button>
                  )}

                  {!hideDeleteIcons && thread.messages.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmAction('clear');
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <Trash2 className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                      Clear chat
                    </button>
                  )}

                  {!isInstalled && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onRequestInstall();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    >
                      <Download className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                      Install to save history
                    </button>
                  )}

                  {!isSelf && !hideDeleteIcons && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmAction('leave');
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      {isGuestLocked ? 'Leave & erase' : 'Delete chat'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Message Request Banner (stays in Requests until you send a reply) */}
      {!needsLanguage && isRequestThread(thread) && (
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
            color: 'var(--app-text)',
          }}
          className="relative z-20 shrink-0 border-b px-4 py-2 text-center text-xs"
        >
          <span className="font-semibold text-violet-600 dark:text-violet-300">Message request</span>
          <span className="text-[var(--app-text-muted)]">
            {' '}· Read freely. Send a message to move {thread.peerName} to your main Chats.
          </span>
        </div>
      )}

      {/* Center Content: Mandatory Language Selection Gate OR Live Translated Chat */}
      <main
        ref={mainRef}
        onClick={() => {
          if (selectedMsgId) setSelectedMsgId(null);
        }}
        className={`relative z-10 flex-1 overflow-y-auto px-4 pt-5 sm:px-6 ${
          needsLanguage ? 'pb-5' : 'pb-16'
        }`}
      >
        {needsLanguage ? (
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center py-4">
            {thread.messages.length > 0 && (
              <p className="mb-3 text-center text-xs font-medium text-violet-300/80 tabular-nums">
                {thread.messages.length === 1
                  ? '1 message received — choose your language to read it'
                  : `${thread.messages.length} messages received — choose your language to read them`}
              </p>
            )}
            <LanguagePicker
              selectedCode={null}
              onSelect={handleLanguagePick}
              peerName={thread.peerName}
            />
          </div>
        ) : (
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-end gap-2.5">
            {thread.messages.length === 0 ? (
              <div className="my-auto py-12 text-center">
                <p className="text-sm font-medium">
                  {isSelf
                    ? 'Your personal Self Chat'
                    : isConnected
                      ? `Connected directly with ${thread.peerName}`
                      : isConnecting
                        ? `Connecting to ${thread.peerName}…`
                        : `${thread.peerName} is offline`}
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--app-text-muted)]">
                  {isSelf
                    ? 'Save notes, tickable checklists, and photos for yourself — always here and easy to access.'
                    : !isConnected && !isConnecting
                      ? `Send messages or photos now—they’ll deliver automatically as soon as ${thread.peerName} comes online.`
                      : errorHint ||
                        `Type in any language—every message you send or receive will appear here in ${myLangOption?.name || 'your language'}.`}
                </p>
                {!isSelf && (slowConnect || connectionState === 'disconnected' || connectionState === 'error') && (
                  <button
                    type="button"
                    onClick={onReconnect}
                    style={{
                      backgroundColor: 'var(--app-surface)',
                      borderColor: 'var(--app-border)',
                    }}
                    className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-medium transition-opacity hover:opacity-90"
                  >
                    <RefreshCw className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                    Retry connection
                  </button>
                )}
              </div>
            ) : (
              <>
                <p className="mb-4 text-center text-xs text-[var(--app-text-muted)]">
                  {isSelf
                    ? `Self Chat · Personal notes, lists & photos · ${isInstalled ? 'Saved on this device' : 'Active session'}`
                    : `Showing chat in ${myLangOption?.name || 'English'} · ${
                        isInstalled ? 'Saved on this device' : 'Disappears on exit'
                      } · Tap a message for options`}
                </p>

                {thread.messages.map((msg) => {
                  if (msg.kind === 'system') {
                    return (
                      <div key={msg.id} className="my-1.5 flex justify-center px-3">
                        <div
                          style={{
                            backgroundColor: 'var(--app-surface-2)',
                            borderColor: 'var(--app-border)',
                          }}
                          className="max-w-[90%] rounded-full border px-3.5 py-1 text-center text-[11px] font-medium leading-snug text-[var(--app-text-muted)]"
                        >
                          <span>{msg.translating ? msg.rawText || msg.text : msg.text}</span>
                        </div>
                      </div>
                    );
                  }

                  const mine = msg.sender === 'me';
                  const isSelected = selectedMsgId === msg.id;

                  if (msg.kind === 'image') {
                    const imgSrc = msg.imageUrl || msg.imageThumb;
                    const isCameraPhoto = msg.imageSource === 'camera';
                    const aspectRatio =
                      msg.imageWidth && msg.imageHeight
                        ? `${msg.imageWidth} / ${msg.imageHeight}`
                        : '4 / 3';
                    const isSaving = savingId === msg.id;
                    const isPeerHidden = !mine && !msg.viewedAt;
                    const canSavePhoto = mine || msg.allowDownload !== false;
                    const isProtectedPhoto = !mine && (msg.protectScreenshot !== false || !canSavePhoto);
                    const remainingMs =
                      typeof msg.expiresAt === 'number' ? Math.max(0, msg.expiresAt - nowTs) : null;
                    const senderPolicyNote =
                      mine && (msg.allowDownload === false || (msg.viewDurationSec ?? 0) > 0)
                        ? [
                            (msg.viewDurationSec ?? 0) > 0
                              ? formatDurationLabel(msg.viewDurationSec!)
                              : '',
                            msg.allowDownload === false ? 'No save' : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : null;

                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isSelf ? 'justify-center' : mine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          style={{
                            backgroundColor: isSelf
                              ? 'var(--app-surface)'
                              : mine
                                ? 'var(--app-bubble-me)'
                                : 'var(--app-bubble-peer)',
                            borderColor: isSelf
                              ? 'var(--app-border)'
                              : mine
                                ? 'var(--app-bubble-me-border)'
                                : 'var(--app-bubble-peer-border)',
                          }}
                          className={`group overflow-hidden rounded-2xl border ${
                            isSelf
                              ? 'w-full max-w-2xl'
                              : `w-[72%] max-w-[276px] sm:max-w-[300px] ${mine ? 'rounded-br-md' : 'rounded-bl-md'}`
                          } ${isSelected ? 'ring-2 ring-violet-400/60 ring-offset-2' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openImageLightbox(msg.id);
                            }}
                            onContextMenu={(e) => {
                              if (isProtectedPhoto || isPeerHidden) e.preventDefault();
                            }}
                            style={
                              isSelf
                                ? { backgroundColor: 'var(--app-surface-2)' }
                                : { aspectRatio, backgroundColor: 'var(--app-surface-2)' }
                            }
                            className={`relative block w-full overflow-hidden text-left focus-visible:outline-none ${
                              isSelf ? 'h-44 sm:h-52' : 'max-h-[290px]'
                            }`}
                          >
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={isPeerHidden ? 'Hidden photo — tap to view' : msg.imageName || 'Shared photo'}
                                loading="lazy"
                                draggable={!isProtectedPhoto && !isPeerHidden}
                                onContextMenu={(e) => {
                                  if (isProtectedPhoto || isPeerHidden) e.preventDefault();
                                }}
                                className={`h-full w-full object-cover transition-all duration-200 ${
                                  isPeerHidden
                                    ? 'protected-media pointer-events-none scale-110 blur-2xl brightness-75'
                                    : isProtectedPhoto
                                      ? 'protected-media pointer-events-none'
                                      : msg.transferring
                                        ? 'opacity-80'
                                        : 'opacity-100'
                                }`}
                              />
                            ) : (
                              <div className="flex h-36 w-full items-center justify-center text-xs text-zinc-500">
                                Photo unavailable
                              </div>
                            )}

                            {(isProtectedPhoto || isPeerHidden) && (
                              <div
                                aria-hidden="true"
                                onContextMenu={(e) => e.preventDefault()}
                                className="protected-media absolute inset-0"
                              />
                            )}

                            {isPeerHidden && !msg.transferring && !msg.transferFailed && (
                              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/35 px-4 text-center text-white backdrop-blur-[2px]">
                                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/55 shadow-lg">
                                  <Eye className="h-5 w-5" aria-hidden="true" />
                                </span>
                                <span className="mt-2 text-xs font-semibold tracking-wide">
                                  Tap to view
                                </span>
                              </div>
                            )}

                            {mine && remainingMs !== null && (
                              <div className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-[11px] font-semibold tabular-nums text-amber-200 backdrop-blur-sm">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                <span>{formatCountdownRemaining(remainingMs)}</span>
                              </div>
                            )}

                            {msg.transferring && (
                              <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] font-medium text-zinc-100 backdrop-blur-sm">
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                <span>{mine ? 'Sending…' : 'Receiving…'}</span>
                              </div>
                            )}

                            {msg.transferFailed && (
                              <div className="absolute left-2.5 top-2.5 rounded-lg bg-rose-950/85 px-2.5 py-1 text-[11px] font-medium text-rose-200">
                                Failed
                              </div>
                            )}

                            {!isPeerHidden && !msg.transferring && !msg.transferFailed && (
                              <span
                                className={`absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm ${
                                  isCameraPhoto ? 'bg-violet-600/85' : 'bg-black/60'
                                }`}
                              >
                                {isCameraPhoto ? (
                                  <>
                                    <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                                    <span>Camera</span>
                                  </>
                                ) : (
                                  <>
                                    <ImageIcon className="h-2.5 w-2.5" aria-hidden="true" />
                                    <span>Gallery</span>
                                  </>
                                )}
                              </span>
                            )}
                          </button>

                          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] tabular-nums text-[var(--app-text-muted)]">
                            <div className="flex items-center gap-1">
                              {!mine && !msg.transferring && !msg.transferFailed && canSavePhoto && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleTriggerSaveImage(msg.id);
                                  }}
                                  className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
                                    msg.savedToDevice
                                      ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                                      : 'bg-violet-600/20 text-violet-800 hover:bg-violet-600/30 dark:text-violet-100'
                                  }`}
                                >
                                  {isSaving ? (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  ) : msg.savedToDevice ? (
                                    <Check className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <Download className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  <span>{msg.savedToDevice ? 'Saved' : 'Save'}</span>
                                </button>
                              )}

                              {!mine && !canSavePhoto && (
                                <span className="inline-flex items-center gap-1 px-1 text-[11px] font-medium text-[var(--app-text-muted)]">
                                  <Lock className="h-3 w-3" aria-hidden="true" />
                                  <span>View only</span>
                                </span>
                              )}

                              {senderPolicyNote && (
                                <span className="inline-flex items-center gap-1 px-1 text-[10px] font-medium text-[var(--app-text-muted)]">
                                  {senderPolicyNote}
                                </span>
                              )}

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMsgId(isSelected ? null : msg.id);
                                }}
                                aria-label="Photo options"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span>{formatMessageTime(msg.ts)}</span>
                              {mine && msg.status === 'sending' && (
                                <Clock className="h-3 w-3" aria-label="Sending" />
                              )}
                              {mine && msg.status === 'sent' && (
                                <Check className="h-3.5 w-3.5" aria-label="Sent" />
                              )}
                              {mine && msg.status === 'delivered' && (
                                <CheckCheck
                                  className="h-3.5 w-3.5 text-teal-500 dark:text-teal-300"
                                  aria-label="Delivered"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (msg.kind === 'list') {
                    const listItems = msg.listItems ?? [];
                    const checkedCount = listItems.filter((it) => it.checked).length;
                    const totalCount = listItems.length;
                    const progressPct =
                      totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0;
                    const canToggleList = isSelf || !mine;

                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isSelf ? 'justify-center' : mine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          style={{
                            backgroundColor: isSelf
                              ? 'var(--app-surface)'
                              : mine
                                ? 'var(--app-bubble-me)'
                                : 'var(--app-bubble-peer)',
                            borderColor: isSelf
                              ? 'var(--app-border)'
                              : mine
                                ? 'var(--app-bubble-me-border)'
                                : 'var(--app-bubble-peer-border)',
                            color: 'var(--app-text)',
                          }}
                          className={`overflow-hidden rounded-2xl border ${
                            isSelf
                              ? 'w-full max-w-2xl'
                              : `w-[86%] max-w-[330px] sm:max-w-[350px] ${mine ? 'rounded-br-md' : 'rounded-bl-md'}`
                          } ${isSelected ? 'ring-2 ring-violet-400/60 ring-offset-2' : ''}`}
                        >
                          {/* Checklist Card Header */}
                          <div
                            style={{ borderColor: 'var(--app-border)' }}
                            className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                                <ListChecks className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <div className="min-w-0">
                                <p className="font-user-text truncate text-sm font-semibold leading-tight">
                                  {msg.listTitle || (isSelf ? 'Personal list' : 'Shared list')}
                                </p>
                                <p className="text-[11px] tabular-nums text-[var(--app-text-muted)]">
                                  {checkedCount} of {totalCount} ticked
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedMsgId(isSelected ? null : msg.id);
                              }}
                              aria-label="List options"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
                            >
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          {/* Subtle Completion Bar */}
                          <div className="h-1 w-full bg-black/5 dark:bg-white/[0.06]">
                            <div
                              style={{ width: `${progressPct}%` }}
                              className="h-full bg-emerald-500 transition-[width] duration-200"
                            />
                          </div>

                          {/* Checklist Items (interactive in Self Chat or when received from peer; read-only progress when sent by you) */}
                          <div className="divide-y divide-black/5 dark:divide-white/[0.06]">
                            {listItems.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                role="checkbox"
                                aria-checked={item.checked}
                                disabled={!canToggleList}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!canToggleList) return;
                                  onToggleListItem(msg.id, item.id);
                                }}
                                className={`flex min-h-[42px] w-full items-start gap-2.5 px-3.5 py-2 text-left transition-colors ${
                                  canToggleList
                                    ? 'cursor-pointer hover:bg-black/[0.03] active:bg-black/[0.06] dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]'
                                    : 'cursor-default opacity-95'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                                    item.checked
                                      ? 'border-emerald-500 bg-emerald-500 text-white'
                                      : 'border-[var(--app-text-muted)]/55 bg-transparent'
                                  }`}
                                >
                                  {item.checked && (
                                    <Check className="h-3.5 w-3.5" strokeWidth={2.75} aria-hidden="true" />
                                  )}
                                </span>
                                <span
                                  className={`font-user-text min-w-0 flex-1 break-words text-[14px] leading-snug ${
                                    item.checked
                                      ? 'text-[var(--app-text-muted)] line-through'
                                      : 'text-[var(--app-text)]'
                                  }`}
                                >
                                  {item.text}
                                </span>
                              </button>
                            ))}
                          </div>

                          {/* Footer Timestamp & Progress Hint */}
                          <div
                            style={{ borderColor: 'var(--app-border)' }}
                            className="flex items-center justify-between gap-2 border-t px-3.5 py-1.5 text-[11px] tabular-nums text-[var(--app-text-muted)]"
                          >
                            <span className="inline-flex items-center gap-1">
                              {!canToggleList && <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />}
                              <span>
                                {canToggleList
                                  ? 'Tap item to tick or untick'
                                  : 'Recipient ticks · View progress'}
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5">
                              <span>{formatMessageTime(msg.ts)}</span>
                              {!isSelf && mine && msg.status === 'sending' && (
                                <Clock className="h-3 w-3" aria-label="Sending" />
                              )}
                              {!isSelf && mine && msg.status === 'sent' && (
                                <Check className="h-3.5 w-3.5" aria-label="Sent" />
                              )}
                              {!isSelf && mine && msg.status === 'delivered' && (
                                <CheckCheck
                                  className="h-3.5 w-3.5 text-teal-500 dark:text-teal-300"
                                  aria-label="Delivered"
                                />
                              )}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const raw = msg.rawText || msg.text;
                  const showingOriginal = Boolean(revealedIds[msg.id]);
                  const displayed = showingOriginal ? raw : msg.text;
                  const dir = !showingOriginal && !msg.translationFailed && targetIsRtl ? 'rtl' : 'auto';

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isSelf ? 'justify-center' : mine ? 'justify-end' : 'justify-start'}`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMsgId(isSelected ? null : msg.id);
                        }}
                        style={{
                          backgroundColor: isSelf
                            ? 'var(--app-surface)'
                            : mine
                              ? 'var(--app-bubble-me)'
                              : 'var(--app-bubble-peer)',
                          borderColor: isSelf
                            ? 'var(--app-border)'
                            : mine
                              ? 'var(--app-bubble-me-border)'
                              : 'var(--app-bubble-peer-border)',
                          color: 'var(--app-text)',
                        }}
                        className={`group rounded-2xl border px-4 py-2.5 text-left text-[15px] leading-relaxed transition-transform active:scale-[0.99] ${
                          isSelf
                            ? 'w-full max-w-2xl py-3'
                            : `max-w-[82%] sm:max-w-[70%] ${mine ? 'rounded-br-md' : 'rounded-bl-md'}`
                        } ${isSelected ? 'ring-2 ring-violet-400/60 ring-offset-2' : ''}`}
                      >
                        <span
                          dir={dir}
                          className={`font-user-text block whitespace-pre-wrap break-words ${
                            msg.translating ? 'opacity-75' : ''
                          }`}
                        >
                          {displayed}
                        </span>
                        <span className="mt-1 flex items-center justify-end gap-1.5 text-[11px] tabular-nums text-[var(--app-text-muted)]">
                          {msg.translating && <span>Translating…</span>}
                          {!msg.translating && (showingOriginal || msg.translationFailed) && (
                            <span>Original</span>
                          )}
                          <span>{formatMessageTime(msg.ts)}</span>
                          {!isSelf && mine && msg.status === 'sending' && (
                            <Clock className="h-3 w-3" aria-label="Sending" />
                          )}
                          {!isSelf && mine && msg.status === 'sent' && (
                            <Check className="h-3.5 w-3.5" aria-label="Sent" />
                          )}
                          {!isSelf && mine && msg.status === 'delivered' && (
                            <CheckCheck className="h-3.5 w-3.5 text-teal-500 dark:text-teal-300" aria-label="Delivered" />
                          )}
                        </span>
                      </button>
                    </div>
                  );
                })}

                {(connectionState === 'disconnected' || connectionState === 'error') && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--app-text-muted)]">
                    <span>{errorHint || 'Peer disconnected.'}</span>
                    <button
                      type="button"
                      onClick={onReconnect}
                      className="font-medium text-violet-600 underline underline-offset-2 hover:text-violet-500 dark:text-violet-300/85 dark:hover:text-violet-200"
                    >
                      Reconnect
                    </button>
                  </div>
                )}
              </>
            )}
            <div ref={listEndRef} />
          </div>
        )}
      </main>

      {/* Drag & Drop Photo Overlay */}
      {isDraggingFiles && !needsLanguage && (
        <div
          className={`pointer-events-none ${
            embedded ? 'absolute' : 'fixed'
          } inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-sm`}
        >
          <div
            style={{
              backgroundColor: 'var(--app-surface)',
              color: 'var(--app-text)',
            }}
            className="flex flex-col items-center gap-2 rounded-3xl border border-dashed border-violet-400/50 px-8 py-6 text-center shadow-2xl"
          >
            <ImagePlus className="h-8 w-8 text-violet-600 dark:text-violet-300/85" aria-hidden="true" />
            <p className="text-sm font-medium">Drop photos to send</p>
            <p className="text-xs text-[var(--app-text-muted)]">Select as many images as you want</p>
          </div>
        </div>
      )}

      {/* Selected Message Action Bar */}
      {selectedMsg && !needsLanguage && (
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="relative z-30 shrink-0 border-t px-4 py-2.5 sm:px-6"
        >
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {selectedMsg.kind === 'image' ? (
                (selectedMsg.sender === 'me' || selectedMsg.allowDownload !== false) && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleTriggerSaveImage(selectedMsg.id);
                      setSelectedMsgId(null);
                    }}
                    style={{
                      backgroundColor: 'var(--app-bubble-me)',
                      borderColor: 'var(--app-bubble-me-border)',
                    }}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                    Save to gallery
                  </button>
                )
              ) : (
                <>
                  {selectedHasDiff && (
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedIds((prev) => ({
                          ...prev,
                          [selectedMsg.id]: !prev[selectedMsg.id],
                        }))
                      }
                      style={{
                        backgroundColor: 'var(--app-bubble-me)',
                        borderColor: 'var(--app-bubble-me-border)',
                      }}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                    >
                      <Languages className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                      {selectedShowingOriginal ? 'Show translated' : 'Show original'}
                    </button>
                  )}

                  {selectedMsg.translationFailed && (
                    <button
                      type="button"
                      onClick={() => {
                        onRetryTranslate(selectedMsg.id);
                        setSelectedMsgId(null);
                      }}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 text-xs font-medium text-amber-800 hover:bg-amber-500/25 dark:text-amber-100 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                      Retry translate
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const copyText =
                        selectedMsg.kind === 'list'
                          ? [
                              selectedMsg.listTitle || 'Shared list',
                              ...(selectedMsg.listItems ?? []).map(
                                (it) => `${it.checked ? '[x]' : '[ ]'} ${it.text}`
                              ),
                            ].join('\n')
                          : selectedShowingOriginal
                            ? selectedRaw
                            : selectedMsg.text;
                      void handleCopyMessage(selectedMsg.id, copyText);
                    }}
                    style={{
                      backgroundColor: 'var(--app-surface-2)',
                      borderColor: 'var(--app-border)',
                    }}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                  >
                    {copiedId === selectedMsg.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[var(--app-text-muted)]" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                </>
              )}

              {!hideDeleteIcons && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMessage(selectedMsg.id, false);
                    setSelectedMsgId(null);
                  }}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 text-xs font-medium text-rose-700 hover:bg-rose-500/25 dark:text-rose-200 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete for me
                </button>
              )}

              {!hideDeleteIcons && !isSelf && selectedMsg.sender === 'me' && isConnected && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMessage(selectedMsg.id, true);
                    setSelectedMsgId(null);
                  }}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-500 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete for both
                </button>
              )}

              {hideDeleteIcons && (
                <span className="inline-flex items-center gap-1 px-2 text-[11px] text-[var(--app-text-muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                  Delete locked
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedMsgId(null)}
              aria-label="Cancel selection"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Message Composer + Above-Input Hold-to-Speak Mic & Separate Live Voice Box */}
      <footer
        style={{
          backgroundColor: 'var(--app-header)',
          borderColor: 'var(--app-border)',
        }}
        className={`${viewportBox ? 'pb-0' : 'pb-safe'} relative z-30 shrink-0 border-t backdrop-blur-md`}
      >
        {/* Above-Input Voice Layer: Separate Live Dictation Box + Hold-to-Speak Mic Trigger */}
        {!needsLanguage && !selectedMsg && (
          <div className="pointer-events-none absolute bottom-full left-0 right-0 z-30 mb-2.5 px-3 sm:px-6">
            <div className="mx-auto flex w-full max-w-3xl flex-col items-end gap-2">
              {/* Inline voice hint / permission notice */}
              {voiceNotice && voicePhase === 'idle' && (
                <div
                  role="status"
                  style={{
                    backgroundColor: 'var(--app-surface)',
                    borderColor: 'var(--app-border)',
                    color: 'var(--app-text)',
                  }}
                  className="pointer-events-auto self-center rounded-2xl border px-3.5 py-2 text-xs font-medium shadow-xl"
                >
                  {voiceNotice}
                </div>
              )}

              {/* Separate Live Dictation Box (shown while holding mic) */}
              {voicePhase !== 'idle' && (
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    backgroundColor: 'var(--app-surface)',
                    borderColor:
                      voicePhase === 'cancelling'
                        ? 'rgba(244, 63, 94, 0.5)'
                        : 'var(--app-bubble-me-border)',
                    color: 'var(--app-text)',
                  }}
                  className="pointer-events-auto w-full rounded-2xl border p-3.5 shadow-2xl"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          voicePhase === 'cancelling'
                            ? 'bg-rose-500'
                            : voicePhase === 'finishing'
                              ? 'bg-amber-400'
                              : 'bg-rose-500'
                        }`}
                      />
                      <span>
                        {voicePhase === 'cancelling'
                          ? 'Release to cancel'
                          : voicePhase === 'finishing'
                            ? 'Sending…'
                            : myLangOption?.nativeName
                              ? `Listening (${myLangOption.nativeName})`
                              : 'Listening…'}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-[var(--app-text-muted)]">
                      {formatVoiceDuration(voiceSeconds)}
                    </span>
                  </div>

                  <p
                    dir={targetIsRtl ? 'rtl' : 'auto'}
                    className={`font-user-text mt-2 min-h-[2.25rem] max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-[15px] leading-snug ${
                      voiceDraft ? '' : 'text-[var(--app-text-muted)]'
                    }`}
                  >
                    {voiceDraft || 'Speak now… your words appear here'}
                  </p>

                  <p className="mt-2 text-[11px] text-[var(--app-text-muted)]">
                    {voicePhase === 'cancelling'
                      ? 'Slide right to keep, or release finger to discard'
                      : 'Release finger to send · Slide left to cancel'}
                  </p>
                </div>
              )}

              {/* Hold-to-Speak Mic Trigger positioned directly above the input box */}
              <div
                role="button"
                tabIndex={-1}
                onPointerDown={handleMicPointerDown}
                onPointerMove={(e) => {
                  if (voicePointerIdRef.current === e.pointerId) {
                    updateVoiceCancelDrag(e.clientX);
                  }
                }}
                onPointerUp={(e) => {
                  if (voicePointerIdRef.current === e.pointerId) {
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // Ignore capture release error
                    }
                  }
                  releaseVoiceHold();
                }}
                onPointerCancel={() => releaseVoiceHold()}
                onMouseDown={(e) => e.preventDefault()}
                onContextMenu={(e) => e.preventDefault()}
                aria-label="Hold to speak and send"
                title="Hold to speak, release to send"
                style={
                  voicePhase === 'idle'
                    ? {
                        backgroundColor: 'var(--app-surface)',
                        borderColor: 'var(--app-border)',
                        color: 'var(--app-text)',
                      }
                    : undefined
                }
                className={`pointer-events-auto flex h-11 w-11 cursor-pointer touch-none select-none items-center justify-center rounded-full border shadow-lg transition-transform duration-150 ${
                  voicePhase === 'cancelling'
                    ? 'scale-110 border-rose-500 bg-rose-600 text-white'
                    : voicePhase === 'listening' || voicePhase === 'finishing'
                      ? 'scale-115 border-violet-400 bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white'
                      : 'hover:border-violet-400/60 active:scale-105'
                }`}
              >
                {voicePhase === 'cancelling' ? (
                  <X className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Mic
                    className={`h-5 w-5 ${
                      voicePhase === 'idle' ? 'text-violet-600 dark:text-violet-300' : 'text-white'
                    }`}
                    aria-hidden="true"
                  />
                )}
              </div>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            handlePickFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2 px-3 py-2.5 sm:px-6">
          <div ref={mediaMenuRef} className="relative shrink-0">
            <button
              type="button"
              disabled={needsLanguage}
              onClick={() => setMediaMenuOpen((o) => !o)}
              aria-label="Attach media or list"
              aria-haspopup="menu"
              aria-expanded={mediaMenuOpen}
              title="Camera, gallery, or list"
              style={
                mediaMenuOpen
                  ? {
                      backgroundColor: 'var(--app-bubble-me)',
                      borderColor: 'var(--app-bubble-me-border)',
                      color: 'var(--app-text)',
                    }
                  : {
                      backgroundColor: 'var(--app-surface-2)',
                      borderColor: 'var(--app-border)',
                      color: 'var(--app-text)',
                    }
              }
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors hover:border-violet-400/50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
            >
              <ImagePlus className="h-5 w-5" aria-hidden="true" />
            </button>

            {mediaMenuOpen && !needsLanguage && (
              <div
                role="menu"
                aria-label="Attachment options"
                style={{
                  backgroundColor: 'var(--app-surface)',
                  borderColor: 'var(--app-border)',
                  color: 'var(--app-text)',
                }}
                className="absolute bottom-14 left-0 z-50 flex flex-col gap-1.5 overflow-hidden rounded-2xl border p-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-label="Create list"
                  title="List"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    setShowChecklistModal(true);
                  }}
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 transition-colors hover:bg-emerald-500/25 active:scale-95 dark:text-emerald-300"
                >
                  <ListChecks className="h-5 w-5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  aria-label="Choose from gallery"
                  title="Gallery"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 transition-colors hover:bg-sky-500/25 active:scale-95 dark:text-sky-300"
                >
                  <ImageIcon className="h-5 w-5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  aria-label="Take photo with camera"
                  title="Camera"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    setShowCameraModal(true);
                  }}
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 transition-colors hover:bg-violet-500/25 active:scale-95 dark:text-violet-300"
                >
                  <Camera className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <textarea
            ref={textareaRef}
            rows={1}
            enterKeyHint="send"
            disabled={needsLanguage}
            value={draft}
            onFocus={() => {
              keyboardFocusActiveRef.current = true;
            }}
            onBlur={() => {
              if (!sendingKeepFocusRef.current) {
                keyboardFocusActiveRef.current = false;
              }
            }}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              needsLanguage
                ? 'Choose your language above to chat…'
                : isSelf
                  ? 'Write a note, or tap + for list & photos…'
                  : `Write or send photos (${myLangOption?.name || 'English'})…`
            }
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
              color: 'var(--app-text)',
            }}
            className="font-user-text max-h-28 min-h-[44px] flex-1 resize-none rounded-2xl border px-4 py-2.5 text-[15px] leading-snug placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400/50 focus:ring-2 focus:ring-violet-400/15 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleSend}
            aria-disabled={needsLanguage || !draft.trim()}
            aria-label="Send message"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${
              needsLanguage || !draft.trim()
                ? 'cursor-not-allowed bg-zinc-400/30 text-[var(--app-text-muted)]'
                : 'bg-violet-600 text-white hover:bg-violet-500 active:scale-95'
            }`}
          >
            <ArrowUp className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </footer>

      {/* Fullscreen Photo Lightbox */}
      {lightboxMsg && (() => {
        const lightboxCanSave = lightboxMsg.sender === 'me' || lightboxMsg.allowDownload !== false;
        const lightboxProtected =
          lightboxMsg.sender === 'peer' &&
          (lightboxMsg.protectScreenshot !== false || !lightboxCanSave);
        const lightboxRemainingMs =
          typeof lightboxMsg.expiresAt === 'number'
            ? Math.max(0, lightboxMsg.expiresAt - nowTs)
            : null;
        const watermarkText = viewerLabel ? `@${viewerLabel}` : 'View only';

        return (
          <div
            role="dialog"
            aria-modal="true"
            onContextMenu={(e) => {
              if (lightboxProtected) e.preventDefault();
            }}
            className={`fixed inset-0 z-[80] flex flex-col bg-[#050507]/95 text-zinc-100 backdrop-blur-md ${
              lightboxProtected ? 'protected-media protected-media-print-hide' : ''
            }`}
            onClick={() => setLightboxId(null)}
          >
            <div
              className="pt-safe flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 sm:px-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setLightboxId(null)}
                  aria-label="Close photo"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-zinc-100">
                    {lightboxMsg.sender === 'me' ? 'You' : thread.peerName}
                  </p>
                  <p className="flex items-center gap-1.5 text-xs tabular-nums text-zinc-400">
                    <span>{formatMessageTime(lightboxMsg.ts)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        lightboxMsg.imageSource === 'camera'
                          ? 'font-medium text-violet-300'
                          : 'text-zinc-300'
                      }
                    >
                      {lightboxMsg.imageSource === 'camera' ? 'Direct Camera' : 'Gallery Photo'}
                    </span>
                    {lightboxMsg.sender === 'me' && lightboxRemainingMs !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-amber-300">
                          Deletes in {formatCountdownRemaining(lightboxRemainingMs)}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {lightboxCanSave ? (
                  <button
                    type="button"
                    disabled={savingId === lightboxMsg.id}
                    onClick={() => void handleTriggerSaveImage(lightboxMsg.id)}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-400/25 bg-[#1F182B] px-3.5 text-xs font-medium text-violet-100 hover:bg-[#271F36] whitespace-nowrap"
                  >
                    {savingId === lightboxMsg.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : lightboxMsg.savedToDevice ? (
                      <Check className="h-3.5 w-3.5 text-teal-300/85" aria-hidden="true" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                    )}
                    <span>{lightboxMsg.savedToDevice ? 'Save again' : 'Save to gallery'}</span>
                  </button>
                ) : (
                  <span className="flex items-center gap-1.5 px-2 text-xs font-medium text-zinc-400">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View only</span>
                  </span>
                )}

                {!hideDeleteIcons && (
                  <button
                    type="button"
                    onClick={() => {
                      const idToDel = lightboxMsg.id;
                      setLightboxId(null);
                      onDeleteMessage(idToDel, false);
                    }}
                    aria-label="Delete photo"
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-rose-300/90 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="relative flex flex-1 items-center justify-center p-4">
              {lightboxIndex > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openImageLightbox(imageMessages[lightboxIndex - 1].id);
                  }}
                  aria-label="Previous photo"
                  className="absolute left-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-black/80"
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
              )}

              <div
                className="relative flex max-h-[82vh] max-w-full items-center justify-center overflow-hidden rounded-xl"
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => {
                  if (lightboxProtected) e.preventDefault();
                }}
              >
                <img
                  src={lightboxMsg.imageUrl || lightboxMsg.imageThumb}
                  alt={lightboxMsg.imageName || 'Shared photo'}
                  draggable={!lightboxProtected}
                  onContextMenu={(e) => {
                    if (lightboxProtected) e.preventDefault();
                  }}
                  className={`max-h-[82vh] max-w-full rounded-xl object-contain transition-all duration-150 ${
                    lightboxProtected ? 'protected-media pointer-events-none select-none' : ''
                  } ${privacyShielded ? 'blur-2xl brightness-0' : ''}`}
                />

                {lightboxProtected && (
                  <>
                    {/* Transparent shield blocks long-press download, drag-out, and right-click Save As */}
                    <div
                      aria-hidden="true"
                      onContextMenu={(e) => e.preventDefault()}
                      className="protected-media absolute inset-0 z-10"
                    />
                    {lightboxMsg.protectScreenshot !== false && !privacyShielded && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-10 flex flex-wrap items-center justify-center gap-12 overflow-hidden opacity-[0.14]"
                      >
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <span
                            key={idx}
                            className="-rotate-24 text-xs font-semibold tracking-wider text-white select-none"
                          >
                            {watermarkText}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {privacyShielded && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#07070b]/95 px-6 text-center">
                    <ShieldAlert className="h-9 w-9 text-rose-400" aria-hidden="true" />
                    <p className="mt-3 text-sm font-semibold text-white">
                      Screen capture blocked
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-zinc-400">
                      Photo hidden while switching apps or pressing capture keys.
                    </p>
                    <button
                      type="button"
                      onClick={() => setPrivacyShielded(false)}
                      className="mt-4 min-h-[40px] rounded-xl bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500"
                    >
                      Tap to resume viewing
                    </button>
                  </div>
                )}
              </div>

              {lightboxIndex < imageMessages.length - 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openImageLightbox(imageMessages[lightboxIndex + 1].id);
                  }}
                  aria-label="Next photo"
                  className="absolute right-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-black/80"
                >
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Language Switcher Modal */}
      {showLangModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setShowLangModal(false)}
        >
          <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <LanguagePicker
              selectedCode={myLanguage}
              onSelect={handleLanguagePick}
              onClose={() => setShowLangModal(false)}
              peerName={thread.peerName}
            />
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setConfirmAction(null)}
        >
          <div
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
              color: 'var(--app-text)',
            }}
            className="w-full max-w-sm rounded-3xl border p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-lg font-semibold">
              {confirmAction === 'clear'
                ? 'Clear messages?'
                : isGuestLocked
                  ? 'Leave and erase chat?'
                  : 'Delete this chat?'}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--app-text-muted)]">
              {confirmAction === 'clear'
                ? 'Remove all messages currently shown in this conversation.'
                : 'This closes the direct connection and removes all messages from this device.'}
            </p>

            <div className="mt-5 flex flex-col gap-2">
              {confirmAction === 'clear' ? (
                <>
                  {!isSelf && isConnected && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearMessages(true);
                        setConfirmAction(null);
                      }}
                      className="min-h-[44px] w-full rounded-xl bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-500"
                    >
                      Clear for both
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClearMessages(false);
                      setConfirmAction(null);
                    }}
                    style={{
                      backgroundColor: 'var(--app-surface-2)',
                      borderColor: 'var(--app-border)',
                      color: 'var(--app-text)',
                    }}
                    className="min-h-[44px] w-full rounded-xl border px-4 text-sm font-medium hover:opacity-90"
                  >
                    Clear for me
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAction(null);
                    onLeaveAndErase();
                  }}
                  className="min-h-[44px] w-full rounded-xl bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-500"
                >
                  {isGuestLocked ? 'Leave & erase' : 'Delete chat'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[44px] w-full rounded-xl px-4 text-sm font-medium text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct In-App Camera Capture Modal (never saves to OS gallery) */}
      {showCameraModal && (
        <CameraCaptureModal
          onCapture={(file) => onSendImages([file], 'camera')}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      {/* Interactive Shared Checklist Creator Modal */}
      {showChecklistModal && (
        <ChecklistComposerModal
          peerName={thread.peerName}
          onSend={(title, items) => onSendList(title, items)}
          onClose={() => setShowChecklistModal(false)}
        />
      )}
    </div>
  );
}
