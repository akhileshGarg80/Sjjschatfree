export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

export interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

export interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent);
}

function normText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

// Rebuilds utterances cleanly and removes Android Chrome's duplicate and cumulative-prefix
// segments so spoken phrases are never repeated multiple times.
export function mergeSegment(acc: string, rawNext: string): string {
  const next = rawNext.replace(/\s+/g, ' ').trim();
  if (!next) return acc;
  if (!acc) return next;

  const accN = normText(acc);
  const nextN = normText(next);

  if (accN === nextN) return acc;
  if (nextN.startsWith(accN)) return next;
  if (accN.startsWith(nextN) || accN.endsWith(nextN)) return acc;

  const accWords = acc.split(' ');
  const nextWords = next.split(' ');
  const maxOverlap = Math.min(accWords.length, nextWords.length);

  for (let k = maxOverlap; k >= 1; k--) {
    const tail = accWords.slice(-k).join(' ').toLowerCase();
    const head = nextWords.slice(0, k).join(' ').toLowerCase();
    if (tail === head) {
      const rest = nextWords.slice(k).join(' ');
      return rest ? `${acc} ${rest}` : acc;
    }
  }

  return `${acc} ${next}`;
}

export function buildTranscriptFromResults(results: SpeechRecognitionEventLike['results']): string {
  let finalText = '';
  let interimText = '';

  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    const piece = res?.[0]?.transcript?.replace(/\s+/g, ' ').trim() ?? '';
    if (!piece) continue;
    if (res.isFinal) {
      finalText = mergeSegment(finalText, piece);
    } else {
      interimText = mergeSegment(interimText, piece);
    }
  }

  return mergeSegment(finalText, interimText);
}

export function formatVoiceDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
