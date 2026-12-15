import {
  ArrowLeft,
  ChevronDown,
  Languages,
  Mic,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { formatMessageTime, generateMessageId } from '../utils/chatStorage';
import { getLanguageByCode, isRtlLanguage } from '../utils/languages';
import {
  buildTranscriptFromResults,
  getSpeechRecognitionCtor,
  isAndroidDevice,
  type SpeechRecognitionLike,
} from '../utils/speechInput';
import { translateText } from '../utils/translator';
import { LanguagePicker } from './LanguagePicker';

type Side = 'top' | 'bottom';

interface SplitMessage {
  id: string;
  speaker: Side;
  rawText: string;
  ts: number;
  topText: string;
  topLang?: string;
  topTranslating: boolean;
  bottomText: string;
  bottomLang?: string;
  bottomTranslating: boolean;
}

interface SplitVoiceViewProps {
  initialBottomLang: string | null;
  embedded?: boolean;
  onBack: () => void;
}

export function SplitVoiceView({ initialBottomLang, embedded = false, onBack }: SplitVoiceViewProps) {
  const [topLang, setTopLang] = useState<string | null>(null);
  const [bottomLang, setBottomLang] = useState<string | null>(initialBottomLang);
  const [pickingFor, setPickingFor] = useState<Side | null>(null);
  const [messages, setMessages] = useState<SplitMessage[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);

  const [listeningSide, setListeningSide] = useState<Side | null>(null);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<{ side: Side; text: string } | null>(null);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const sessionIdRef = useRef(0);
  const latestTranscriptRef = useRef('');
  const cancelledRef = useRef(false);
  const topLangRef = useRef<string | null>(topLang);
  const bottomLangRef = useRef<string | null>(bottomLang);
  const messagesRef = useRef<SplitMessage[]>(messages);
  const topEndRef = useRef<HTMLDivElement | null>(null);
  const bottomEndRef = useRef<HTMLDivElement | null>(null);

  // Horizontal swipe-back gesture state (from left or right)
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const touchSwipeRef = useRef<{
    startX: number;
    startY: number;
    tracking: boolean;
    lockedAxis: 'x' | 'y' | null;
  } | null>(null);

  topLangRef.current = topLang;
  bottomLangRef.current = bottomLang;
  messagesRef.current = messages;

  const speechSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    topEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    bottomEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, liveTranscript]);

  // Clean up mic session and speech playback on unmount.
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      sessionIdRef.current += 1;
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore abort errors on unmount
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const translateForSide = useCallback(
    async (msgId: string, side: Side, rawText: string, targetLang: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id !== msgId
            ? m
            : side === 'top'
              ? { ...m, topTranslating: true }
              : { ...m, bottomTranslating: true }
        )
      );

      const result = await translateText(rawText, targetLang);
      const currentLang = side === 'top' ? topLangRef.current : bottomLangRef.current;
      if (currentLang !== targetLang) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.id !== msgId
            ? m
            : side === 'top'
              ? {
                  ...m,
                  topText: result.failed ? m.rawText : result.text,
                  topLang: result.failed ? undefined : targetLang,
                  topTranslating: false,
                }
              : {
                  ...m,
                  bottomText: result.failed ? m.rawText : result.text,
                  bottomLang: result.failed ? undefined : targetLang,
                  bottomTranslating: false,
                }
        )
      );
    },
    []
  );

  const commitSpokenMessage = useCallback(
    (speaker: Side, rawInput: string) => {
      const rawText = rawInput.trim();
      if (!rawText) return;

      const id = generateMessageId();
      const ts = Date.now();
      const tLang = topLangRef.current;
      const bLang = bottomLangRef.current;

      const entry: SplitMessage = {
        id,
        speaker,
        rawText,
        ts,
        topText: rawText,
        topTranslating: Boolean(tLang),
        bottomText: rawText,
        bottomTranslating: Boolean(bLang),
      };

      setMessages((prev) => [...prev, entry]);

      if (tLang) void translateForSide(id, 'top', rawText, tLang);
      if (bLang) void translateForSide(id, 'bottom', rawText, bLang);
    },
    [translateForSide]
  );

  const stopListening = useCallback(
    (discard: boolean) => {
      const activeSide = listeningSide;
      const captured = latestTranscriptRef.current.trim();
      cancelledRef.current = true;
      sessionIdRef.current += 1;

      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          if (discard) rec.abort();
          else rec.stop();
        } catch {
          // Ignore stop/abort race errors
        }
      }

      latestTranscriptRef.current = '';
      setListeningSide(null);
      setLiveTranscript('');

      if (!discard && activeSide && captured) {
        commitSpokenMessage(activeSide, captured);
      }
    },
    [commitSpokenMessage, listeningSide]
  );

  const startListening = useCallback(
    (side: Side) => {
      const chosenCode = side === 'top' ? topLangRef.current : bottomLangRef.current;
      const langOpt = getLanguageByCode(chosenCode);
      if (!langOpt) {
        setPickingFor(side);
        return;
      }

      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setVoiceError({
          side,
          text: 'Voice recognition is not supported in this browser. Open in Chrome, Edge, or Safari.',
        });
        return;
      }

      // If this exact side is already listening, finalize and send immediately.
      if (listeningSide === side) {
        stopListening(false);
        return;
      }

      // If the opposite side is listening, commit its text cleanly before switching mics.
      if (listeningSide && listeningSide !== side) {
        stopListening(false);
      }

      if (ttsSupported) {
        window.speechSynthesis.cancel();
        setSpeakingKey(null);
      }

      setVoiceError(null);
      latestTranscriptRef.current = '';
      cancelledRef.current = false;
      const currentSession = ++sessionIdRef.current;

      const rec = new Ctor();
      rec.lang = langOpt.speechCode;
      // Android Chrome repeats cumulative final results when continuous=true; single-utterance mode prevents duplication.
      rec.continuous = !isAndroidDevice();
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        if (sessionIdRef.current !== currentSession) return;
        const combined = buildTranscriptFromResults(event.results);
        latestTranscriptRef.current = combined;
        setLiveTranscript(combined);
      };

      rec.onerror = (event) => {
        if (sessionIdRef.current !== currentSession) return;
        if (event.error === 'aborted') return;
        let msg = 'Could not hear clearly. Tap Speak and try again.';
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          msg = 'Microphone permission blocked. Allow mic access in your browser.';
        } else if (event.error === 'audio-capture') {
          msg = 'No microphone detected on this device.';
        } else if (event.error === 'network') {
          msg = 'Internet connection is needed for voice recognition.';
        }
        setVoiceError({ side, text: msg });
      };

      rec.onend = () => {
        if (sessionIdRef.current !== currentSession) return;
        recognitionRef.current = null;
        const captured = latestTranscriptRef.current.trim();
        latestTranscriptRef.current = '';
        setListeningSide(null);
        setLiveTranscript('');
        if (!cancelledRef.current && captured) {
          commitSpokenMessage(side, captured);
        }
      };

      recognitionRef.current = rec;
      setListeningSide(side);
      setLiveTranscript('');

      try {
        rec.start();
      } catch {
        recognitionRef.current = null;
        setListeningSide(null);
        setVoiceError({ side, text: 'Could not start microphone. Please try again.' });
      }
    },
    [commitSpokenMessage, listeningSide, stopListening, ttsSupported]
  );

  const handleSelectLanguage = (side: Side, code: string) => {
    if (side === 'top') {
      topLangRef.current = code;
      setTopLang(code);
    } else {
      bottomLangRef.current = code;
      setBottomLang(code);
    }
    setPickingFor(null);
    setVoiceError((prev) => (prev?.side === side ? null : prev));

    // Translate all existing messages for that half into the newly selected language.
    for (const msg of messagesRef.current) {
      const current = side === 'top' ? msg.topLang : msg.bottomLang;
      if (current !== code) {
        void translateForSide(msg.id, side, msg.rawText, code);
      }
    }
  };

  const handleSpeakAloud = (key: string, text: string, langCode: string | null) => {
    if (!ttsSupported) return;
    if (speakingKey === key) {
      window.speechSynthesis.cancel();
      setSpeakingKey(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const opt = getLanguageByCode(langCode);
    if (opt) utterance.lang = opt.speechCode;
    utterance.onend = () => setSpeakingKey(null);
    utterance.onerror = () => setSpeakingKey(null);
    setSpeakingKey(key);
    window.speechSynthesis.speak(utterance);
  };

  const renderHalf = (side: Side) => {
    const isTop = side === 'top';
    const langCode = isTop ? topLang : bottomLang;
    const langOpt = getLanguageByCode(langCode);
    const rtl = isRtlLanguage(langCode);
    const isRecording = listeningSide === side;
    const otherRecording = listeningSide !== null && listeningSide !== side;
    const errorForSide = voiceError?.side === side ? voiceError.text : null;

    const accentBtn = isTop
      ? 'bg-teal-600 hover:bg-teal-500 border border-teal-500/25 text-white dark:bg-teal-800/85 dark:hover:bg-teal-700/85 dark:text-teal-50'
      : 'bg-violet-600 hover:bg-violet-500 border border-violet-500/25 text-white dark:bg-violet-800/80 dark:hover:bg-violet-700/80 dark:text-violet-50';
    const bubbleTone = isTop
      ? 'bg-teal-500/15 border border-teal-500/25 text-[var(--app-text)] dark:bg-[#122629] dark:border-teal-400/20'
      : 'bg-violet-500/15 border border-violet-500/25 text-[var(--app-text)] dark:bg-[#1E1629] dark:border-violet-400/20';
    const liveBorder = isTop
      ? 'border-teal-500/35 bg-teal-500/10 dark:border-teal-400/30 dark:bg-teal-950/40'
      : 'border-violet-500/35 bg-violet-500/10 dark:border-violet-400/30 dark:bg-violet-950/40';
    const selectBorder = isTop
      ? 'hover:border-teal-500/45 dark:hover:border-teal-400/35'
      : 'hover:border-violet-500/45 dark:hover:border-violet-400/35';

    return (
      <section
        aria-label={isTop ? 'Opposite person side' : 'Your side'}
        style={{ backgroundColor: 'var(--app-bg)' }}
        className={`relative flex min-h-0 flex-1 flex-col ${
          isTop ? 'rotate-180 [padding-bottom:max(0px,env(safe-area-inset-top))]' : 'pb-safe'
        }`}
      >
        {/* Scrollable Conversation Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6">
          <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-end gap-2">
            {!langOpt ? (
              <div className="my-auto flex flex-col items-center py-4 text-center">
                <p className="font-display text-base font-semibold text-[var(--app-text)]">
                  Select your language
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--app-text-muted)]">
                  Choose from English or 22 Indian languages before speaking.
                </p>
                <button
                  type="button"
                  onClick={() => setPickingFor(side)}
                  className={`mt-3.5 flex min-h-[44px] items-center gap-2 rounded-2xl px-5 text-sm font-medium transition-colors whitespace-nowrap ${accentBtn}`}
                >
                  <Languages className="h-4 w-4 opacity-90" aria-hidden="true" />
                  Choose language
                </button>
              </div>
            ) : messages.length === 0 && !isRecording ? (
              <div className="my-auto py-4 text-center">
                <p className="text-sm font-medium text-[var(--app-text)]">
                  Ready in{' '}
                  <span
                    className={
                      isTop
                        ? 'text-teal-600 dark:text-teal-300/85'
                        : 'text-violet-600 dark:text-violet-300/85'
                    }
                  >
                    {langOpt.nativeName}
                  </span>
                </p>
                <p className="mt-1 text-xs text-[var(--app-text-muted)]">
                  {otherRecording
                    ? 'Other person is speaking…'
                    : speechSupported
                      ? 'Tap the mic below and speak.'
                      : 'Voice input requires Chrome, Edge, or Safari.'}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const mine = msg.speaker === side;
                const text = isTop ? msg.topText : msg.bottomText;
                const translating = isTop ? msg.topTranslating : msg.bottomTranslating;
                const speakKey = `${side}:${msg.id}`;
                const isPlaying = speakingKey === speakKey;

                return (
                  <div
                    key={speakKey}
                    className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      style={
                        mine
                          ? undefined
                          : {
                              backgroundColor: 'var(--app-bubble-peer)',
                              borderColor: 'var(--app-bubble-peer-border)',
                              color: 'var(--app-text)',
                            }
                      }
                      className={`max-w-[84%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug sm:max-w-[74%] ${
                        mine ? `rounded-br-md ${bubbleTone}` : 'rounded-bl-md border'
                      }`}
                    >
                      <p
                        dir={rtl ? 'rtl' : 'auto'}
                        className={`font-user-text whitespace-pre-wrap break-words ${
                          translating ? 'opacity-70' : ''
                        }`}
                      >
                        {text}
                      </p>
                      <div className="mt-1 flex items-center justify-end gap-2 text-[11px] tabular-nums text-[var(--app-text-muted)]">
                        {translating && <span>Translating…</span>}
                        <span>{formatMessageTime(msg.ts)}</span>
                        {ttsSupported && !translating && (
                          <button
                            type="button"
                            onClick={() => handleSpeakAloud(speakKey, text, langCode)}
                            aria-label={isPlaying ? 'Stop playback' : 'Play message aloud'}
                            className={`-mr-1 flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                              isPlaying
                                ? isTop
                                  ? 'bg-teal-500/20 text-teal-600 dark:text-teal-300'
                                  : 'bg-violet-500/20 text-violet-600 dark:text-violet-300'
                                : 'text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10'
                            }`}
                          >
                            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {isRecording && (
              <div className="flex justify-end">
                <div
                  className={`max-w-[84%] rounded-2xl rounded-br-md border px-3.5 py-2 text-[15px] leading-snug text-[var(--app-text)] sm:max-w-[74%] ${liveBorder}`}
                >
                  <p dir={rtl ? 'rtl' : 'auto'} className="font-user-text whitespace-pre-wrap break-words">
                    {liveTranscript || 'Listening…'}
                  </p>
                </div>
              </div>
            )}

            <div ref={isTop ? topEndRef : bottomEndRef} />
          </div>
        </div>

        {/* Voice Error Hint */}
        {errorForSide && (
          <p role="alert" className="px-4 pb-1.5 text-center text-xs text-rose-500 dark:text-rose-300">
            {errorForSide}
          </p>
        )}

        {/* Voice-Only Control Bar (No typing box) */}
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="shrink-0 border-t px-4 py-2.5 sm:px-6"
        >
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setPickingFor(side)}
              aria-label={
                langOpt ? `Change language from ${langOpt.name}` : 'Select language'
              }
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className={`flex min-h-[44px] max-w-[160px] items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors whitespace-nowrap ${selectBorder}`}
            >
              <span className="truncate">
                {langOpt ? langOpt.nativeName : 'Language'}
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 ${
                  isTop
                    ? 'text-teal-600 dark:text-teal-300/70'
                    : 'text-violet-600 dark:text-violet-300/70'
                }`}
                aria-hidden="true"
              />
            </button>

            <div className="flex items-center gap-2">
              {isRecording && (
                <button
                  type="button"
                  onClick={() => stopListening(true)}
                  aria-label="Cancel recording"
                  style={{
                    backgroundColor: 'var(--app-surface-2)',
                    borderColor: 'var(--app-border)',
                    color: 'var(--app-text)',
                  }}
                  className="flex h-12 w-12 items-center justify-center rounded-full border transition-opacity hover:opacity-85"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                disabled={!langOpt || !speechSupported}
                onClick={() => startListening(side)}
                aria-label={isRecording ? 'Stop speaking and send' : 'Tap to speak'}
                className={`flex h-12 min-w-[132px] items-center justify-center gap-2 rounded-full px-5 text-sm font-medium transition-colors active:scale-[0.98] disabled:border-transparent disabled:bg-zinc-400/30 disabled:text-[var(--app-text-muted)] whitespace-nowrap ${
                  isRecording
                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                    : accentBtn
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    Send
                  </>
                ) : (
                  <>
                    <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
                    Speak
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (embedded || e.touches.length !== 1 || pickingFor) return;
    const t = e.touches[0];
    touchSwipeRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      tracking: true,
      lockedAxis: null,
    };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const st = touchSwipeRef.current;
    if (!st || !st.tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    if (!st.lockedAxis) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      st.lockedAxis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
    }
    if (st.lockedAxis === 'x') {
      const clamped = Math.max(-140, Math.min(140, dx));
      setSwipeOffsetX(clamped);
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const st = touchSwipeRef.current;
    touchSwipeRef.current = null;
    if (!st || !st.tracking) {
      setSwipeOffsetX(0);
      return;
    }
    const t = e.changedTouches[0];
    const dx = t ? t.clientX - st.startX : 0;
    const dy = t ? t.clientY - st.startY : 0;
    setSwipeOffsetX(0);
    if (st.lockedAxis === 'x' && Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      stopListening(true);
      onBack();
    }
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchSwipeRef.current = null;
        setSwipeOffsetX(0);
      }}
      style={{
        backgroundColor: 'var(--app-bg)',
        color: 'var(--app-text)',
        transform: !embedded && swipeOffsetX ? `translateX(${swipeOffsetX * 0.35}px)` : undefined,
        transition: !embedded && swipeOffsetX ? 'none' : 'transform 180ms ease-out',
      }}
      className={
        embedded
          ? 'relative flex h-full w-full flex-col overflow-hidden'
          : 'fixed inset-0 z-30 flex flex-col'
      }
    >
      {/* Top Half — Rotated 180° to face the person opposite you */}
      {renderHalf('top')}

      {/* Center Split Seam with Back & Clear */}
      <div
        style={{
          backgroundColor: 'var(--app-header)',
          borderColor: 'var(--app-border)',
          color: 'var(--app-text)',
        }}
        className="relative z-20 flex h-11 shrink-0 items-center justify-between border-y px-3 sm:px-6"
      >
        <button
          type="button"
          onClick={() => {
            stopListening(true);
            onBack();
          }}
          className="flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>

        <span className="font-display text-xs font-medium tracking-wide text-[var(--app-text-muted)] whitespace-nowrap">
          {topLang && bottomLang ? (
            <>
              <span className="text-violet-600 dark:text-violet-300/80">
                {getLanguageByCode(bottomLang)?.name}
              </span>
              <span className="mx-1.5 opacity-50">·</span>
              <span className="text-teal-600 dark:text-teal-300/80">
                {getLanguageByCode(topLang)?.name}
              </span>
            </>
          ) : (
            'Split voice'
          )}
        </span>

        {messages.length > 0 ? (
          confirmClear ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[36px] rounded-lg px-2 text-xs text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setConfirmClear(false);
                }}
                className="min-h-[36px] rounded-lg bg-rose-600 px-2.5 text-xs font-medium text-white hover:bg-rose-500"
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              aria-label="Clear conversation"
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          )
        ) : (
          <span className="w-14 shrink-0" aria-hidden="true" />
        )}
      </div>

      {/* Bottom Half — Right-side up facing you */}
      {renderHalf('bottom')}

      {/* Rotated-Aware Fullscreen Language Picker Overlay */}
      {pickingFor && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPickingFor(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md ${pickingFor === 'top' ? 'rotate-180' : ''}`}
          >
            <LanguagePicker
              selectedCode={pickingFor === 'top' ? topLang : bottomLang}
              onSelect={(code) => handleSelectLanguage(pickingFor, code)}
              onClose={() => setPickingFor(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
