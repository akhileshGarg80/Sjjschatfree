import type { ChatThread, ParsedPeerTarget } from '../types';

const ID_KEY = 'blinkqr_peer_id_v1';
const NAME_KEY = 'blinkqr_display_name_v1';
const LANG_KEY = 'blinkqr_language_v1';
const THREADS_KEY = 'blinkqr_threads_v1';
const PEER_PREFIX = 'bqr-';
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const SELF_CHAT_PEER_ID = 'bqr-self-notes';

export function isSelfChat(peerId?: string | null): boolean {
  return peerId === SELF_CHAT_PEER_ID;
}

export function createSelfThread(existing?: Partial<ChatThread>): ChatThread {
  return {
    peerId: SELF_CHAT_PEER_ID,
    peerName: 'Self Chat (You)',
    peerUsername: undefined,
    peerLang: undefined,
    messages: existing?.messages ?? [],
    updatedAt: existing?.updatedAt ?? Date.now(),
    unread: 0,
  };
}

export function ensureSelfThreadInRecord(
  threads: Record<string, ChatThread>
): Record<string, ChatThread> {
  const existing = threads[SELF_CHAT_PEER_ID];
  if (
    existing &&
    existing.peerName === 'Self Chat (You)' &&
    existing.unread === 0
  ) {
    return threads;
  }
  return {
    ...threads,
    [SELF_CHAT_PEER_ID]: createSelfThread(existing),
  };
}

export function generatePeerId(guest = false): string {
  const length = guest ? 9 : 8;
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let body = '';
  for (let i = 0; i < length; i++) {
    body += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${PEER_PREFIX}${body}`;
}

export function generateMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function formatShortCode(peerId: string): string {
  const clean = peerId.startsWith(PEER_PREFIX) ? peerId.slice(PEER_PREFIX.length) : peerId;
  if (clean.length === 8) {
    return `${clean.slice(0, 4).toUpperCase()}-${clean.slice(4).toUpperCase()}`;
  }
  return clean.toUpperCase();
}

export function buildShareUrl(
  peerId: string,
  displayName: string,
  username?: string | null
): string {
  const url = new URL('/', window.location.origin);
  url.searchParams.set('p', peerId);
  const trimmed = displayName.trim();
  if (trimmed) {
    url.searchParams.set('n', trimmed.slice(0, 28));
  }
  if (username && username.trim()) {
    url.searchParams.set('u', username.trim().toLowerCase());
  }
  return url.toString();
}

export function isValidPeerId(raw: string): boolean {
  return /^[a-zA-Z0-9_-]{4,48}$/.test(raw);
}

export function parsePeerInput(rawInput: string): ParsedPeerTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Try parsing as a full URL (from Google Lens, native camera, or copy-paste)
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('?p=') || trimmed.includes('?peer=') || trimmed.includes('#peer=')) {
    try {
      const normalized = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `${window.location.origin}/${trimmed.replace(/^\/+/, '')}`;
      const url = new URL(normalized);
      let peerId = url.searchParams.get('p') || url.searchParams.get('peer') || '';
      const peerName = url.searchParams.get('n') || url.searchParams.get('name') || undefined;
      const peerUsername = url.searchParams.get('u') || undefined;

      if (!peerId && url.hash) {
        const hashMatch = url.hash.match(/(?:peer|p)=([a-zA-Z0-9_-]+)/);
        if (hashMatch) peerId = hashMatch[1];
      }

      if (peerId && isValidPeerId(peerId)) {
        const normalizedId = peerId.toLowerCase();
        const inferredUsername =
          peerUsername?.trim().toLowerCase() ||
          (normalizedId.startsWith('bqr-u-') ? normalizedId.slice(6) : undefined);
        return {
          peerId: normalizedId,
          peerName: peerName ? peerName.trim().slice(0, 28) : undefined,
          peerUsername: inferredUsername,
        };
      }
    } catch {
      return null;
    }
  }

  // Raw short code (e.g. "K7M3-X9P2", "k7m3x9p2", "bqr-k7m3x9p2", or "bqr-u-alice")
  const compact = trimmed.toLowerCase().replace(/\s+/g, '');
  if (compact.startsWith(PEER_PREFIX) && isValidPeerId(compact)) {
    return {
      peerId: compact,
      peerUsername: compact.startsWith('bqr-u-') ? compact.slice(6) : undefined,
    };
  }
  const alnum = compact.replace(/-/g, '');
  if (/^[a-z0-9]{8,9}$/.test(alnum)) {
    return { peerId: `${PEER_PREFIX}${alnum}` };
  }
  return null;
}

export function readInitialUrlTarget(): ParsedPeerTarget | null {
  if (typeof window === 'undefined') return null;
  return parsePeerInput(window.location.href);
}

export function clearUrlTarget(): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = window.location.origin + '/';
  window.history.replaceState({}, '', cleanUrl);
}

export function loadOrCreateOwnPeerId(isGuestSession: boolean): string {
  if (isGuestSession) {
    return generatePeerId(true);
  }
  try {
    const saved = window.localStorage.getItem(ID_KEY);
    if (saved && isValidPeerId(saved)) {
      return saved;
    }
    const created = generatePeerId(false);
    window.localStorage.setItem(ID_KEY, created);
    return created;
  } catch {
    return generatePeerId(false);
  }
}

export function saveOwnPeerId(peerId: string): void {
  try {
    window.localStorage.setItem(ID_KEY, peerId);
  } catch {
    // Ignore storage restriction errors
  }
}

export function loadDisplayName(isGuestSession: boolean): string {
  if (isGuestSession) return '';
  try {
    return window.localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveDisplayName(name: string, isGuestSession: boolean): void {
  if (isGuestSession) return;
  try {
    const trimmed = name.trim().slice(0, 28);
    if (trimmed) {
      window.localStorage.setItem(NAME_KEY, trimmed);
    } else {
      window.localStorage.removeItem(NAME_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

export function loadPreferredLanguage(canPersist: boolean): string | null {
  if (!canPersist) return null;
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

export function savePreferredLanguage(langCode: string | null, canPersist: boolean): void {
  if (!canPersist) return;
  try {
    if (langCode) {
      window.localStorage.setItem(LANG_KEY, langCode);
    } else {
      window.localStorage.removeItem(LANG_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

function getThreadsStorageKey(username?: string | null): string {
  const clean = username?.trim().toLowerCase();
  return clean ? `blinkqr_threads_u_${clean}` : THREADS_KEY;
}

export function loadSavedThreads(username?: string | null): Record<string, ChatThread> {
  try {
    const raw = window.localStorage.getItem(getThreadsStorageKey(username));
    if (!raw) return ensureSelfThreadInRecord({});
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return ensureSelfThreadInRecord({});
    const now = Date.now();
    const normalized: Record<string, ChatThread> = {};
    for (const [peerId, thread] of Object.entries(parsed as Record<string, ChatThread>)) {
      normalized[peerId] = {
        ...thread,
        messages: (thread.messages ?? [])
          .filter((m) => !(typeof m.expiresAt === 'number' && m.expiresAt <= now))
          .map((m) => ({
            ...m,
            rawText: typeof m.rawText === 'string' ? m.rawText : m.text,
            translating: false,
            transferring: false,
            imageUrl: m.kind === 'image' ? m.imageThumb || undefined : undefined,
          })),
      };
    }
    return ensureSelfThreadInRecord(normalized);
  } catch {
    return ensureSelfThreadInRecord({});
  }
}

export function persistSavedThreads(
  threads: Record<string, ChatThread>,
  username?: string | null
): void {
  try {
    const sanitized: Record<string, ChatThread> = {};
    for (const [peerId, thread] of Object.entries(threads)) {
      sanitized[peerId] = {
        ...thread,
        messages: thread.messages.map((m) => {
          if (m.kind !== 'image') return m;
          return {
            ...m,
            imageUrl: undefined,
            transferring: false,
          };
        }),
      };
    }
    window.localStorage.setItem(getThreadsStorageKey(username), JSON.stringify(sanitized));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function clearPersistedThreads(username?: string | null): void {
  try {
    window.localStorage.removeItem(getThreadsStorageKey(username));
  } catch {
    // Ignore storage restriction errors
  }
}

export function defaultPeerLabel(peerId: string): string {
  if (peerId.startsWith('bqr-u-')) {
    return `@${peerId.slice(6)}`;
  }
  return `Peer ${formatShortCode(peerId).slice(0, 4)}`;
}

export function getInitials(label: string): string {
  const cleaned = label.trim();
  if (!cleaned) return 'P';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

const AVATAR_GRADIENTS = [
  'from-violet-900/90 to-slate-800',
  'from-teal-900/90 to-slate-800',
  'from-indigo-900/90 to-slate-800',
  'from-rose-950/90 to-slate-800',
  'from-amber-950/90 to-slate-800',
];

export function getAvatarGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

export function formatMessageTime(ts: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(ts);
}

export function formatThreadTime(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();

  if (sameDay) {
    return formatMessageTime(ts);
  }
  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays < 7) {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(ts);
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(ts);
}

const DELETE_PROTECTION_KEY = 'blinkqr_hide_delete_v1';

export function loadDeleteProtection(): boolean {
  try {
    return window.localStorage.getItem(DELETE_PROTECTION_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveDeleteProtection(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(DELETE_PROTECTION_KEY, '1');
    } else {
      window.localStorage.removeItem(DELETE_PROTECTION_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

export function isRequestThread(thread: ChatThread): boolean {
  if (isSelfChat(thread.peerId)) return false;
  const hasMyMessage = thread.messages.some(
    (m) => m.sender === 'me' && m.kind !== 'system'
  );
  if (hasMyMessage) return false;
  return thread.messages.some((m) => m.sender === 'peer' && m.kind !== 'system');
}
