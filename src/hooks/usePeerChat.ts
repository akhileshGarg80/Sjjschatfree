import Peer, { type DataConnection } from 'peerjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ChatThread,
  ChecklistItem,
  GossipUserRecord,
  ImagePrivacySettings,
  ImageSource,
  MailboxItem,
  NodeStatus,
  PeerConnectionState,
  ProfileUpdatePayload,
  UserProfile,
  WirePacket,
} from '../types';
import {
  clearPersistedThreads,
  createSelfThread,
  defaultPeerLabel,
  ensureSelfThreadInRecord,
  generateMessageId,
  generatePeerId,
  isSelfChat,
  loadDisplayName,
  loadOrCreateOwnPeerId,
  loadPreferredLanguage,
  loadSavedThreads,
  persistSavedThreads,
  saveDisplayName,
  saveOwnPeerId,
  savePreferredLanguage,
  SELF_CHAT_PEER_ID,
} from '../utils/chatStorage';
import { getLanguageByCode } from '../utils/languages';
import { translateText } from '../utils/translator';
import {
  base64ToBlob,
  blobToBase64,
  clearAllPersistedMedia,
  clearAllRuntimeMedia,
  clearPersistedMediaForOwner,
  deletePersistedMediaById,
  deletePersistedMediaByPeer,
  enqueueAutoGallerySave,
  getRuntimeMedia,
  IMAGE_CHUNK_CHARS,
  loadAllPersistedMedia,
  loadAutoSavePreference,
  migratePersistedMediaPeer,
  persistMediaRecord,
  prepareImageForSend,
  registerRuntimeMedia,
  revokeRuntimeMedia,
  saveAutoSavePreference,
  saveImageToGallery,
  sliceIntoChunks,
} from '../utils/imageMedia';
import {
  drainPendingMailboxForUser,
  enqueueMailboxItem,
  listOutboxItemsBySender,
  removeOutboxItemById,
} from '../utils/mailboxStorage';
import {
  fetchUserRedirectFromGun,
  forceGunReconnect,
  pushImageViewToGun,
  pushMailboxItemToGun,
  subscribeAcksFromGun,
  subscribeImageViewsFromGun,
  subscribeInboxFromGun,
} from '../utils/gunRelay';
import {
  openSyncBus,
  peerIdToUsername,
  postSyncBusEvent,
} from '../utils/userDirectory';
import {
  ensureWebPushSubscription,
  isNotificationsActive,
  isPeerNotificationAllowed,
  migratePeerNotificationTarget,
  sendRemoteWebPush,
  showChatSystemNotification,
  syncAllAllowedPeersToGun,
  syncAllowedPeersToIdb,
} from '../utils/notifications';

interface UsePeerChatOptions {
  isInstalled: boolean;
  isGuestSession: boolean;
  activePeerId: string | null;
  currentUser: UserProfile | null;
  directory: Record<string, UserProfile>;
  imagePrivacy: ImagePrivacySettings;
  onMergeUsers: (users: GossipUserRecord[]) => void;
  getDirectorySnapshot: () => GossipUserRecord[];
  onAutoOpenPeer: (peerId: string) => void;
  onIncomingNotice: (peerId: string, peerName: string) => void;
  onPeerMigrated?: (oldPeerId: string, newPeerId: string) => void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function isConnHealthy(conn: DataConnection | undefined): boolean {
  if (!conn || !conn.open) return false;
  const dc = (conn as unknown as { dataChannel?: RTCDataChannel }).dataChannel;
  if (dc && dc.readyState !== 'open') return false;
  const pc = (conn as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
  if (
    pc &&
    (pc.iceConnectionState === 'failed' ||
      pc.iceConnectionState === 'closed' ||
      pc.connectionState === 'failed' ||
      pc.connectionState === 'closed')
  ) {
    return false;
  }
  return true;
}

function formatPeerProfileChangeText(p: ProfileUpdatePayload): string {
  const nameChanged = p.oldDisplayName.trim() !== p.newDisplayName.trim();
  const userChanged = p.oldUsername !== p.newUsername;
  const actor = p.oldDisplayName.trim() || `@${p.oldUsername}`;
  if (nameChanged && userChanged) {
    return `${actor} changed their display name to ${p.newDisplayName} and username to @${p.newUsername}.`;
  }
  if (nameChanged) {
    return `${actor} changed their display name to ${p.newDisplayName}.`;
  }
  if (userChanged) {
    return `${actor} changed their username from @${p.oldUsername} to @${p.newUsername}.`;
  }
  return `${actor} updated their profile.`;
}

function formatSelfProfileChangeText(p: ProfileUpdatePayload): string {
  const nameChanged = p.oldDisplayName.trim() !== p.newDisplayName.trim();
  const userChanged = p.oldUsername !== p.newUsername;
  if (nameChanged && userChanged) {
    return `You changed your display name to ${p.newDisplayName} and username to @${p.newUsername}.`;
  }
  if (nameChanged) {
    return `You changed your display name to ${p.newDisplayName}.`;
  }
  if (userChanged) {
    return `You changed your username from @${p.oldUsername} to @${p.newUsername}.`;
  }
  return 'You updated your profile.';
}

function formatChecklistSummaryText(title: string | undefined, items: ChecklistItem[]): string {
  const cleanTitle = title?.trim();
  const countLabel = items.length === 1 ? '1 item' : `${items.length} items`;
  return cleanTitle ? `${cleanTitle} (${countLabel})` : `Checklist (${countLabel})`;
}

function sanitizeChecklistItems(
  raw: unknown,
  fallbackTs: number
): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ChecklistItem[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 200) : '';
    if (!text) continue;
    let itemId =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `item-${i}-${generateMessageId()}`;
    if (seenIds.has(itemId)) {
      itemId = `${itemId}-${i}`;
    }
    seenIds.add(itemId);
    out.push({
      id: itemId,
      text,
      checked: Boolean(obj.checked),
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : fallbackTs,
    });
  }
  return out;
}

export function usePeerChat({
  isInstalled,
  isGuestSession,
  activePeerId,
  currentUser,
  directory,
  imagePrivacy,
  onMergeUsers,
  getDirectorySnapshot,
  onAutoOpenPeer,
  onIncomingNotice,
  onPeerMigrated,
}: UsePeerChatOptions) {
  const canPersist = isInstalled || Boolean(currentUser);
  const activeUsername = currentUser?.username ?? null;
  const activeOwnerKey = activeUsername ? `u:${activeUsername}` : isInstalled ? 'pwa' : 'guest';

  const [guestPeerId, setGuestPeerId] = useState<string>(() =>
    loadOrCreateOwnPeerId(isGuestSession)
  );
  const ownPeerId = currentUser?.peerId || guestPeerId;
  const [peerEpoch, setPeerEpoch] = useState(0);
  const [displayName, setDisplayNameState] = useState<string>(() =>
    currentUser?.displayName || loadDisplayName(isGuestSession)
  );
  const [preferredLanguage, setPreferredLanguageState] = useState<string | null>(() =>
    loadPreferredLanguage(canPersist) || (currentUser ? 'en' : null)
  );
  const [nodeStatus, setNodeStatus] = useState<NodeStatus>('initializing');
  const [threadStore, setThreadStore] = useState<{
    owner: string;
    data: Record<string, ChatThread>;
  }>(() => ({
    owner: activeOwnerKey,
    data: ensureSelfThreadInRecord(
      currentUser
        ? loadSavedThreads(currentUser.username)
        : isInstalled
          ? loadSavedThreads(null)
          : {}
    ),
  }));
  const threads = threadStore.data;
  const setThreads = useCallback(
    (
      updater:
        | Record<string, ChatThread>
        | ((prev: Record<string, ChatThread>) => Record<string, ChatThread>)
    ) => {
      setThreadStore((prev) => {
        const nextData = typeof updater === 'function' ? updater(prev.data) : updater;
        if (nextData === prev.data) return prev;
        return { owner: prev.owner, data: nextData };
      });
    },
    []
  );

  const [connectionStates, setConnectionStates] = useState<
    Record<string, PeerConnectionState>
  >({});
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [errorHints, setErrorHints] = useState<Record<string, string>>({});
  const [autoSaveImages, setAutoSaveImagesState] = useState<boolean>(() =>
    loadAutoSavePreference()
  );

  const peerRef = useRef<Peer | null>(null);
  const connsRef = useRef<Map<string, DataConnection>>(new Map());
  const connCreatedAtRef = useRef<WeakMap<DataConnection, number>>(new WeakMap());
  const pendingQueueRef = useRef<Map<string, WirePacket[]>>(new Map());
  const pendingImageQueueRef = useRef<
    Map<
      string,
      Array<{
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
        source: ImageSource;
        allowDownload: boolean;
        viewDurationSec: number;
        protectScreenshot: boolean;
      }>
    >
  >(new Map());
  const imageSendChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const incomingMediaRef = useRef<
    Map<
      string,
      {
        peerId: string;
        meta: Extract<WirePacket, { type: 'img-start' }>;
        chunks: string[];
        received: number;
      }
    >
  >(new Map());
  const pendingDialsRef = useRef<Set<string>>(new Set());
  const unavailableRetryRef = useRef<number>(0);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  const activePeerRef = useRef<string | null>(activePeerId);
  const activeOwnerKeyRef = useRef<string>(activeOwnerKey);
  const displayNameRef = useRef<string>(displayName);
  const preferredLangRef = useRef<string | null>(preferredLanguage);
  const isInstalledRef = useRef<boolean>(isInstalled);
  const canPersistRef = useRef<boolean>(canPersist);
  const currentUserRef = useRef<UserProfile | null>(currentUser);
  const imagePrivacyRef = useRef<ImagePrivacySettings>(imagePrivacy);
  const autoSaveRef = useRef<boolean>(autoSaveImages);
  const threadsRef = useRef<Record<string, ChatThread>>(threads);
  const onAutoOpenRef = useRef(onAutoOpenPeer);
  const onIncomingNoticeRef = useRef(onIncomingNotice);
  const onMergeUsersRef = useRef(onMergeUsers);
  const getDirectorySnapshotRef = useRef(getDirectorySnapshot);
  const onPeerMigratedRef = useRef(onPeerMigrated);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  activePeerRef.current = activePeerId;
  activeOwnerKeyRef.current = activeOwnerKey;
  displayNameRef.current = currentUser?.displayName || displayName;
  preferredLangRef.current = preferredLanguage;
  isInstalledRef.current = isInstalled;
  canPersistRef.current = canPersist;
  currentUserRef.current = currentUser;
  imagePrivacyRef.current = imagePrivacy;
  autoSaveRef.current = autoSaveImages;
  threadsRef.current = threads;
  onAutoOpenRef.current = onAutoOpenPeer;
  onIncomingNoticeRef.current = onIncomingNotice;
  onMergeUsersRef.current = onMergeUsers;
  getDirectorySnapshotRef.current = getDirectorySnapshot;
  onPeerMigratedRef.current = onPeerMigrated;

  // Keep display name, language & loaded threads synced cleanly when active profile changes.
  // When a user renames their own username (ownPeerId changes while profile edits),
  // preserve active dials so WebRTC automatically reconnects using the new Peer ID.
  const prevOwnerKeyRef = useRef<string | undefined>(undefined);
  const isRenamingOwnAccountRef = useRef<boolean>(false);
  useEffect(() => {
    if (currentUser) {
      setDisplayNameState(currentUser.displayName);
      if (!preferredLangRef.current) {
        const savedLang = loadPreferredLanguage(true) || 'en';
        preferredLangRef.current = savedLang;
        setPreferredLanguageState(savedLang);
        savePreferredLanguage(savedLang, true);
      }
    }
    if (prevOwnerKeyRef.current !== undefined && prevOwnerKeyRef.current !== activeOwnerKey) {
      const wasRenaming = isRenamingOwnAccountRef.current;
      isRenamingOwnAccountRef.current = false;
      if (!wasRenaming) {
        pendingQueueRef.current.clear();
        pendingImageQueueRef.current.clear();
        pendingDialsRef.current.clear();
        incomingMediaRef.current.clear();
        unavailableRetryRef.current = 0;
        clearAllRuntimeMedia();
        setConnectionStates({});
        setTypingPeers({});
        setErrorHints({});
      } else {
        setTypingPeers({});
        setErrorHints({});
      }
      const nextThreads = ensureSelfThreadInRecord(
        activeUsername
          ? loadSavedThreads(activeUsername)
          : isInstalledRef.current
            ? loadSavedThreads(null)
            : {}
      );
      setThreadStore({ owner: activeOwnerKey, data: nextThreads });
    }
    syncAllowedPeersToIdb(activeUsername);
    prevOwnerKeyRef.current = activeOwnerKey;
  }, [activeOwnerKey, activeUsername, currentUser]);

  // Keep existing chat list & headers in real-time sync whenever the global directory updates.
  useEffect(() => {
    setThreads((prev) => {
      let changed = false;
      const next: Record<string, ChatThread> = {};
      for (const [pid, thread] of Object.entries(prev)) {
        const uname = thread.peerUsername || peerIdToUsername(pid) || undefined;
        const dirUser = uname ? directory[uname] : undefined;
        if (
          dirUser &&
          ((dirUser.displayName && dirUser.displayName !== thread.peerName) ||
            (dirUser.lang && dirUser.lang !== thread.peerLang))
        ) {
          changed = true;
          next[pid] = {
            ...thread,
            peerName: dirUser.displayName || thread.peerName,
            peerLang: dirUser.lang || thread.peerLang,
          };
        } else {
          next[pid] = thread;
        }
      }
      return changed ? next : prev;
    });
  }, [directory, setThreads]);

  const setConnState = useCallback((peerId: string, state: PeerConnectionState) => {
    setConnectionStates((prev) => (prev[peerId] === state ? prev : { ...prev, [peerId]: state }));
  }, []);

  const ensureThread = useCallback(
    (peerId: string, preferredName?: string, peerLang?: string, peerUsername?: string) => {
      const validLang = getLanguageByCode(peerLang)?.code;
      const inferredUsername = peerUsername?.trim().toLowerCase() || peerIdToUsername(peerId) || undefined;
      setThreads((prev) => {
        const existing = prev[peerId];
        if (existing) {
          const nextName =
            preferredName && preferredName.trim()
              ? preferredName.trim().slice(0, 28)
              : existing.peerName;
          const nextLang = validLang || existing.peerLang;
          const nextUsername = inferredUsername || existing.peerUsername;
          if (
            nextName !== existing.peerName ||
            nextLang !== existing.peerLang ||
            nextUsername !== existing.peerUsername
          ) {
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: nextName,
                peerLang: nextLang,
                peerUsername: nextUsername,
              },
            };
          }
          return prev;
        }
        return {
          ...prev,
          [peerId]: {
            peerId,
            peerName: preferredName?.trim().slice(0, 28) || defaultPeerLabel(peerId),
            peerUsername: inferredUsername,
            peerLang: validLang,
            messages: [],
            updatedAt: Date.now(),
            unread: 0,
          },
        };
      });
    },
    []
  );

  const notifySystemForIncoming = useCallback(
    (
      peerId: string,
      msgId: string,
      senderName: string,
      kind: 'text' | 'image',
      bodyText: string,
      peerUsername?: string
    ) => {
      if (!msgId || notifiedIdsRef.current.has(msgId)) return;
      if (
        !isPeerNotificationAllowed(
          currentUserRef.current?.username ?? null,
          peerId,
          peerUsername
        )
      ) {
        return;
      }
      const isLookingAtThisChat =
        typeof document !== 'undefined' &&
        !document.hidden &&
        document.hasFocus() &&
        activePeerRef.current === peerId;
      if (isLookingAtThisChat) return;

      if (notifiedIdsRef.current.size >= 300) {
        notifiedIdsRef.current.clear();
      }
      notifiedIdsRef.current.add(msgId);
      void showChatSystemNotification({
        peerId,
        senderName,
        kind,
        body: bodyText,
      });
    },
    []
  );

  const runMessageTranslation = useCallback(
    async (
      peerId: string,
      messageId: string,
      rawText: string,
      targetLang: string
    ): Promise<string> => {
      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        const found = existing.messages.some((m) => m.id === messageId);
        if (!found) return prev;
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: existing.messages.map((m) =>
              m.id === messageId ? { ...m, translating: true, translationFailed: false } : m
            ),
          },
        };
      });

      const result = await translateText(rawText, targetLang);
      // Drop stale results if the user switched language while this request was in flight.
      if (preferredLangRef.current !== targetLang) return rawText;

      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        let changed = false;
        const nextMsgs = existing.messages.map((m) => {
          if (m.id !== messageId) return m;
          changed = true;
          return {
            ...m,
            text: result.failed ? m.rawText : result.text,
            translatedLang: result.failed ? undefined : targetLang,
            detectedLang: result.detectedLang,
            translating: false,
            translationFailed: m.kind === 'system' ? false : Boolean(result.failed),
          };
        });
        if (!changed) return prev;
        return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
      });
      return result.failed ? rawText : result.text;
    },
    []
  );

  const connectToPeerRef = useRef<
    ((peerId: string, preferredName?: string, peerUsername?: string) => void) | null
  >(null);

  const applyRemoteProfileUpdate = useCallback(
    (payload: ProfileUpdatePayload) => {
      if (!payload || !payload.oldUsername || !payload.newUsername) return;
      const cleanOldUser = payload.oldUsername.trim().toLowerCase();
      const cleanNewUser = payload.newUsername.trim().toLowerCase();
      const oldPid = payload.oldPeerId || `bqr-u-${cleanOldUser}`;
      const newPid = payload.newPeerId || `bqr-u-${cleanNewUser}`;
      const newDisplay = (payload.newDisplayName || cleanNewUser).trim().slice(0, 28);
      const oldDisplay = (payload.oldDisplayName || cleanOldUser).trim().slice(0, 28);
      const ts = payload.ts || Date.now();
      const eventId = payload.eventId || generateMessageId();

      onMergeUsersRef.current([
        {
          username: cleanNewUser,
          displayName: newDisplay,
          peerId: newPid,
          online: true,
          lastSeen: ts,
        },
      ]);

      const curThreads = threadsRef.current;
      let matchedKey: string | null = null;
      if (curThreads[oldPid]) matchedKey = oldPid;
      else if (curThreads[newPid]) matchedKey = newPid;
      else {
        for (const [pid, t] of Object.entries(curThreads)) {
          if (t.peerUsername === cleanOldUser || t.peerUsername === cleanNewUser) {
            matchedKey = pid;
            break;
          }
        }
      }

      if (!matchedKey) return;

      const changed = oldDisplay !== newDisplay || cleanOldUser !== cleanNewUser;
      const sysText = formatPeerProfileChangeText({
        ...payload,
        oldUsername: cleanOldUser,
        newUsername: cleanNewUser,
        oldPeerId: oldPid,
        newPeerId: newPid,
        oldDisplayName: oldDisplay,
        newDisplayName: newDisplay,
      });

      const targetLang = preferredLangRef.current;
      const shouldTranslate =
        Boolean(targetLang) && targetLang !== 'en' && targetLang !== 'en-roman';
      let insertedSysMsg = false;

      setThreads((prev) => {
        const keyNow = prev[oldPid]
          ? oldPid
          : prev[newPid]
            ? newPid
            : Object.keys(prev).find(
                (k) =>
                  prev[k]?.peerUsername === cleanOldUser ||
                  prev[k]?.peerUsername === cleanNewUser
              );
        if (!keyNow) return prev;
        const sourceThread = prev[keyNow];
        const targetKey = oldPid !== newPid ? newPid : keyNow;
        const existingTarget = targetKey !== keyNow ? prev[targetKey] : undefined;

        const combinedMessages = existingTarget
          ? (() => {
              const map = new Map<string, ChatMessage>();
              for (const m of existingTarget.messages) map.set(m.id, m);
              for (const m of sourceThread.messages) map.set(m.id, m);
              return Array.from(map.values()).sort((a, b) => a.ts - b.ts);
            })()
          : [...sourceThread.messages];

        const alreadyHasEvent = combinedMessages.some(
          (m) => m.systemEventId === eventId || m.id === eventId
        );

        if (changed && !alreadyHasEvent) {
          insertedSysMsg = true;
          combinedMessages.push({
            id: eventId,
            sender: 'peer',
            kind: 'system',
            rawText: sysText,
            text: sysText,
            systemEventId: eventId,
            translating: shouldTranslate,
            ts,
          });
        }

        const nextThread: ChatThread = {
          ...sourceThread,
          peerId: targetKey,
          peerName: newDisplay,
          peerUsername: cleanNewUser,
          messages: combinedMessages,
          updatedAt: Math.max(
            sourceThread.updatedAt,
            existingTarget?.updatedAt ?? 0,
            changed && !alreadyHasEvent ? ts : 0
          ),
          unread: (sourceThread.unread || 0) + (existingTarget?.unread || 0),
        };

        const copy = { ...prev };
        if (keyNow !== targetKey) {
          delete copy[keyNow];
        }
        copy[targetKey] = nextThread;
        return copy;
      });

      const finalKey = oldPid !== newPid ? newPid : matchedKey;

      if (matchedKey !== finalKey) {
        const oldConn = connsRef.current.get(matchedKey);
        if (oldConn) {
          connsRef.current.delete(matchedKey);
          oldConn.removeAllListeners();
          try {
            oldConn.close();
          } catch {
            // Ignore close errors
          }
        }
        const qPkts = pendingQueueRef.current.get(matchedKey);
        if (qPkts?.length) {
          pendingQueueRef.current.delete(matchedKey);
          const existingQ = pendingQueueRef.current.get(finalKey) ?? [];
          pendingQueueRef.current.set(finalKey, [...existingQ, ...qPkts]);
        }
        const qImgs = pendingImageQueueRef.current.get(matchedKey);
        if (qImgs?.length) {
          pendingImageQueueRef.current.delete(matchedKey);
          const existingIQ = pendingImageQueueRef.current.get(finalKey) ?? [];
          pendingImageQueueRef.current.set(finalKey, [...existingIQ, ...qImgs]);
        }
        if (pendingDialsRef.current.delete(matchedKey)) {
          pendingDialsRef.current.add(finalKey);
        }

        setConnectionStates((prev) => {
          if (!(matchedKey in prev)) return prev;
          const copy = { ...prev };
          const st = copy[matchedKey];
          delete copy[matchedKey];
          if (!(finalKey in copy)) copy[finalKey] = st;
          return copy;
        });
        setTypingPeers((prev) => {
          if (!(matchedKey in prev)) return prev;
          const copy = { ...prev };
          delete copy[matchedKey];
          return copy;
        });
        setErrorHints((prev) => {
          if (!(matchedKey in prev)) return prev;
          const copy = { ...prev };
          delete copy[matchedKey];
          return copy;
        });

        if (canPersistRef.current) {
          void migratePersistedMediaPeer(matchedKey, finalKey);
        }
        migratePeerNotificationTarget(
          currentUserRef.current?.username ?? null,
          matchedKey,
          cleanOldUser,
          finalKey,
          cleanNewUser
        );
        if (activePeerRef.current === matchedKey) {
          onPeerMigratedRef.current?.(matchedKey, finalKey);
        }
        connectToPeerRef.current?.(finalKey, newDisplay, cleanNewUser);
      }

      if (insertedSysMsg && shouldTranslate && targetLang) {
        void runMessageTranslation(finalKey, eventId, sysText, targetLang);
      }
    },
    [runMessageTranslation, setThreads]
  );

  const applyChecklistToggle = useCallback(
    (
      peerIdHint: string,
      messageId: string,
      itemId: string,
      checked: boolean,
      ts: number
    ) => {
      if (!messageId || !itemId) return;
      setThreads((prev) => {
        // Locate target thread by peerIdHint or fallback scan if peerId migrated
        let targetPeerKey = prev[peerIdHint] ? peerIdHint : '';
        if (
          !targetPeerKey ||
          !prev[targetPeerKey].messages.some((m) => m.id === messageId)
        ) {
          for (const [pid, t] of Object.entries(prev)) {
            if (t.messages.some((m) => m.id === messageId)) {
              targetPeerKey = pid;
              break;
            }
          }
        }
        if (!targetPeerKey) return prev;
        const thread = prev[targetPeerKey];
        let changed = false;
        const nextMessages = thread.messages.map((m) => {
          if (m.id !== messageId || m.kind !== 'list' || !Array.isArray(m.listItems)) {
            return m;
          }
          let itemChanged = false;
          const nextItems = m.listItems.map((it) => {
            if (it.id !== itemId) return it;
            const prevUpdated = it.updatedAt ?? 0;
            if (ts < prevUpdated) return it;
            if (it.checked === checked && prevUpdated === ts) return it;
            itemChanged = true;
            return { ...it, checked, updatedAt: ts };
          });
          if (!itemChanged && !(m.sender === 'me' && m.status !== 'delivered')) {
            return m;
          }
          changed = true;
          return {
            ...m,
            listItems: nextItems,
            status: m.sender === 'me' ? ('delivered' as const) : m.status,
          };
        });
        if (!changed) return prev;
        return {
          ...prev,
          [targetPeerKey]: {
            ...thread,
            messages: nextMessages,
          },
        };
      });
    },
    [setThreads]
  );

  // Persist thread history & chosen language only when threadStore matches the active owner.
  useEffect(() => {
    if (!canPersist) return;
    if (threadStore.owner !== activeOwnerKey) return;
    if (!activeUsername) {
      saveOwnPeerId(ownPeerId);
      if (displayName.trim()) {
        saveDisplayName(displayName, false);
      }
    }
    if (preferredLanguage) {
      savePreferredLanguage(preferredLanguage, true);
    }
    persistSavedThreads(threadStore.data, activeUsername);
  }, [canPersist, activeOwnerKey, activeUsername, threadStore, ownPeerId, displayName, preferredLanguage]);

  // Hydrate full-resolution images from IndexedDB when running in persisted mode.
  useEffect(() => {
    if (!canPersist) return;
    let cancelled = false;
    const startedOwnerKey = activeOwnerKey;
    void loadAllPersistedMedia().then((urlMap) => {
      if (cancelled || urlMap.size === 0 || activeOwnerKeyRef.current !== startedOwnerKey) return;
      setThreads((prev) => {
        let changed = false;
        const next: Record<string, ChatThread> = {};
        for (const [pid, thread] of Object.entries(prev)) {
          let threadChanged = false;
          const msgs = thread.messages.map((m) => {
            if (m.kind !== 'image') return m;
            const restoredUrl = urlMap.get(m.id);
            if (restoredUrl && m.imageUrl !== restoredUrl) {
              threadChanged = true;
              return { ...m, imageUrl: restoredUrl, transferring: false, transferFailed: false };
            }
            return m;
          });
          if (threadChanged) {
            changed = true;
            next[pid] = { ...thread, messages: msgs };
          } else {
            next[pid] = thread;
          }
        }
        return changed ? next : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [canPersist, activeOwnerKey, setThreads]);

  // Shared delivery pipeline for both local IndexedDB mailbox and remote GunDB relay inbox
  const ingestDeliveredItems = useCallback(
    async (items: MailboxItem[]) => {
      const user = currentUserRef.current;
      if (!user || items.length === 0) return;

      const startedOwnerKey = activeOwnerKeyRef.current;
      const targetLang = preferredLangRef.current;
      const ackedBySender = new Map<string, string[]>();
      const toTranslate: Array<{
        peerId: string;
        id: string;
        text: string;
        senderName: string;
        peerUsername?: string;
      }> = [];
      const notices: Array<{ peerId: string; peerName: string }> = [];

      for (const item of items) {
        if (activeOwnerKeyRef.current !== startedOwnerKey) return;

        if (item.kind === 'profile-update' && item.profileUpdate) {
          applyRemoteProfileUpdate(item.profileUpdate);
          const list = ackedBySender.get(item.fromUsername) ?? [];
          list.push(item.id);
          ackedBySender.set(item.fromUsername, list);
          continue;
        }

        if (item.kind === 'list-toggle' && item.listTargetMsgId && item.listItemId) {
          applyChecklistToggle(
            item.fromPeerId,
            item.listTargetMsgId,
            item.listItemId,
            Boolean(item.listChecked),
            item.ts
          );
          const list = ackedBySender.get(item.fromUsername) ?? [];
          list.push(item.id);
          ackedBySender.set(item.fromUsername, list);
          continue;
        }

        let runtimeUrl: string | undefined;
        let imageBlob: Blob | undefined;
        if (item.kind === 'image') {
          if (item.imageData) {
            imageBlob = new Blob([item.imageData], { type: item.mime || 'image/jpeg' });
          } else if (item.blob instanceof Blob) {
            imageBlob = item.blob;
          }
          if (imageBlob) {
            const safeFileName = item.fileName || `blinkqr-${item.ts}.jpg`;
            runtimeUrl = registerRuntimeMedia(item.id, imageBlob, safeFileName);
            await persistMediaRecord({
              id: item.id,
              peerId: item.fromPeerId,
              ownerUsername: user.username,
              blob: imageBlob,
              fileName: safeFileName,
              mime: item.mime || imageBlob.type || 'image/jpeg',
              ts: item.ts,
            });
          }
        }

        const senderPeerId = item.fromPeerId;
        const senderLabel = item.fromDisplayName || `@${item.fromUsername}`;
        const isCurrent = activePeerRef.current === senderPeerId;
        const wasAlreadyPresent = Boolean(
          threadsRef.current[senderPeerId]?.messages.some((m) => m.id === item.id)
        );
        let insertedNew = false;
        const listItemsClean =
          item.kind === 'list' ? sanitizeChecklistItems(item.listItems, item.ts) : [];
        const listSummary =
          item.kind === 'list'
            ? formatChecklistSummaryText(item.listTitle, listItemsClean)
            : '';

        if (item.kind === 'list' && listItemsClean.length === 0) {
          continue;
        }

        setThreads((prev) => {
          const existing = prev[senderPeerId] ?? {
            peerId: senderPeerId,
            peerName: senderLabel,
            peerUsername: item.fromUsername,
            peerLang: item.fromLang,
            messages: [],
            updatedAt: item.ts,
            unread: 0,
          };
          const existingMsg = existing.messages.find((m) => m.id === item.id);
          if (existingMsg) {
            if (
              item.kind === 'image' &&
              runtimeUrl &&
              (existingMsg.transferring ||
                existingMsg.transferFailed ||
                !existingMsg.imageUrl ||
                existingMsg.imageUrl === existingMsg.imageThumb)
            ) {
              return {
                ...prev,
                [senderPeerId]: {
                  ...existing,
                  messages: existing.messages.map((m) =>
                    m.id === item.id
                      ? {
                          ...m,
                          imageUrl: runtimeUrl,
                          imageBytes: imageBlob?.size ?? m.imageBytes,
                          imageSource: item.source === 'camera' ? 'camera' : m.imageSource ?? 'gallery',
                          transferring: false,
                          transferFailed: false,
                        }
                      : m
                  ),
                },
              };
            }
            return prev;
          }

          insertedNew = true;
          const nextMsg: ChatMessage =
            item.kind === 'image'
              ? {
                  id: item.id,
                  sender: 'peer',
                  kind: 'image',
                  rawText: 'Photo',
                  text: 'Photo',
                  imageUrl: runtimeUrl || item.thumb,
                  imageThumb: item.thumb,
                  imageName: item.fileName,
                  imageMime: item.mime,
                  imageWidth: item.width,
                  imageHeight: item.height,
                  imageBytes: item.bytes ?? imageBlob?.size,
                  imageSource: item.source === 'camera' ? 'camera' : 'gallery',
                  allowDownload: item.allowDownload !== false,
                  viewDurationSec: typeof item.viewDurationSec === 'number' ? item.viewDurationSec : 0,
                  protectScreenshot: item.protectScreenshot !== false,
                  transferring: false,
                  ts: item.ts,
                }
              : item.kind === 'list'
                ? {
                    id: item.id,
                    sender: 'peer',
                    kind: 'list',
                    rawText: listSummary,
                    text: listSummary,
                    listTitle: item.listTitle?.trim() || undefined,
                    listItems: listItemsClean,
                    ts: item.ts,
                  }
                : {
                    id: item.id,
                    sender: 'peer',
                    rawText: item.text,
                    text: item.text,
                    translating: Boolean(targetLang),
                    ts: item.ts,
                  };

          return {
            ...prev,
            [senderPeerId]: {
              ...existing,
              peerName: senderLabel || existing.peerName,
              peerUsername: item.fromUsername || existing.peerUsername,
              peerLang: item.fromLang || existing.peerLang,
              messages: [...existing.messages, nextMsg],
              updatedAt: Math.max(existing.updatedAt, item.ts),
              unread: isCurrent ? 0 : existing.unread + 1,
            },
          };
        });

        if (!wasAlreadyPresent) {
          if (item.kind === 'image') {
            notifySystemForIncoming(
              senderPeerId,
              item.id,
              senderLabel,
              'image',
              'Sent you a photo',
              item.fromUsername
            );
          } else if (item.kind === 'list') {
            notifySystemForIncoming(
              senderPeerId,
              item.id,
              senderLabel,
              'text',
              `Sent a list: ${listSummary}`,
              item.fromUsername
            );
          } else if (targetLang) {
            toTranslate.push({
              peerId: senderPeerId,
              id: item.id,
              text: item.text,
              senderName: senderLabel,
              peerUsername: item.fromUsername,
            });
          } else {
            notifySystemForIncoming(
              senderPeerId,
              item.id,
              senderLabel,
              'text',
              item.text,
              item.fromUsername
            );
          }
        } else if (insertedNew && item.kind === 'text' && targetLang) {
          toTranslate.push({
            peerId: senderPeerId,
            id: item.id,
            text: item.text,
            senderName: senderLabel,
            peerUsername: item.fromUsername,
          });
        }
        if (
          (insertedNew || !wasAlreadyPresent) &&
          !isCurrent &&
          isPeerNotificationAllowed(user.username, senderPeerId, item.fromUsername)
        ) {
          notices.push({ peerId: senderPeerId, peerName: senderLabel });
        }

        const list = ackedBySender.get(item.fromUsername) ?? [];
        list.push(item.id);
        ackedBySender.set(item.fromUsername, list);
      }

      for (const t of toTranslate) {
        if (preferredLangRef.current) {
          const transPromise = runMessageTranslation(t.peerId, t.id, t.text, preferredLangRef.current);
          void Promise.race([
            transPromise,
            new Promise<string>((r) => window.setTimeout(() => r(t.text), 1400)),
          ]).then((preview) => {
            notifySystemForIncoming(
              t.peerId,
              t.id,
              t.senderName,
              'text',
              preview,
              t.peerUsername
            );
          });
        }
      }

      if (notices.length > 0) {
        const lastNotice = notices[notices.length - 1];
        onIncomingNoticeRef.current(lastNotice.peerId, lastNotice.peerName);
      }

      ackedBySender.forEach((ids, fromUsername) => {
        postSyncBusEvent({
          type: 'delivered-ack',
          ids,
          toUsername: user.username,
          fromUsername,
        });
      });
    },
    [applyChecklistToggle, applyRemoteProfileUpdate, notifySystemForIncoming, runMessageTranslation, setThreads]
  );

  // Deliver queued offline messages & images from local recipient mailbox when online
  const deliverMailboxItems = useCallback(async () => {
    const user = currentUserRef.current;
    if (!user) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const startedOwnerKey = activeOwnerKeyRef.current;
    const items = await drainPendingMailboxForUser(user.username);
    if (items.length === 0) return;
    if (activeOwnerKeyRef.current !== startedOwnerKey) return;

    await ingestDeliveredItems(items);
  }, [ingestDeliveredItems]);

  const flushLocalOutboxToGun = useCallback(async () => {
    const user = currentUserRef.current;
    if (!user) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const unsent = await listOutboxItemsBySender(user.username);
    if (unsent.length === 0) return;
    for (const item of unsent) {
      if (item.kind === 'profile-update' || item.kind === 'list-toggle') {
        await pushMailboxItemToGun(item);
        continue;
      }
      const ok = await pushMailboxItemToGun(item);
      if (ok && item.toUsername && item.fromUsername) {
        void sendRemoteWebPush({
          toUsername: item.toUsername,
          fromUsername: item.fromUsername,
          title: item.fromDisplayName || `@${item.fromUsername}`,
          body:
            item.kind === 'image'
              ? 'Sent you a photo'
              : item.kind === 'list'
                ? `Sent a list: ${item.text}`
                : item.text,
          peerId: item.fromPeerId,
          kind: item.kind === 'image' ? 'image' : 'text',
        });
      }
    }
  }, []);

  useEffect(() => {
    if (!activeUsername) return;
    void deliverMailboxItems();
    void flushLocalOutboxToGun();
    syncAllAllowedPeersToGun(activeUsername);
    if (isNotificationsActive()) {
      void ensureWebPushSubscription(activeUsername);
    }

    const markAckDelivered = (ackIds: string[]) => {
      if (ackIds.length === 0) return;
      const ackSet = new Set(ackIds);
      for (const id of ackIds) {
        void removeOutboxItemById(id);
      }
      setThreads((prev) => {
        let changed = false;
        const next: Record<string, ChatThread> = {};
        for (const [pid, thread] of Object.entries(prev)) {
          let tChanged = false;
          const msgs = thread.messages.map((m) => {
            if (ackSet.has(m.id) && m.status !== 'delivered') {
              tChanged = true;
              return { ...m, status: 'delivered' as const };
            }
            return m;
          });
          if (tChanged) {
            changed = true;
            next[pid] = { ...thread, messages: msgs };
          } else {
            next[pid] = thread;
          }
        }
        return changed ? next : prev;
      });
    };

    const applySenderImageView = (id: string, viewedAt: number, incomingExpiresAt?: number) => {
      if (!id) return;
      void removeOutboxItemById(id);
      const now = Date.now();
      let shouldDropMedia = false;

      setThreads((prev) => {
        let changed = false;
        const next: Record<string, ChatThread> = {};
        for (const [pid, thread] of Object.entries(prev)) {
          let tChanged = false;
          const nextMsgs: ChatMessage[] = [];
          for (const m of thread.messages) {
            if (m.id === id && m.kind === 'image' && m.sender === 'me') {
              const dur =
                typeof m.viewDurationSec === 'number' && m.viewDurationSec > 0
                  ? m.viewDurationSec
                  : 0;
              const targetExpiresAt =
                typeof incomingExpiresAt === 'number' && incomingExpiresAt > 0
                  ? incomingExpiresAt
                  : dur > 0
                    ? viewedAt + dur * 1000
                    : undefined;

              if (typeof targetExpiresAt === 'number' && targetExpiresAt <= now) {
                tChanged = true;
                shouldDropMedia = true;
                continue;
              }
              if (
                m.viewedAt !== viewedAt ||
                m.expiresAt !== targetExpiresAt ||
                m.status !== 'delivered'
              ) {
                tChanged = true;
                nextMsgs.push({
                  ...m,
                  viewedAt: m.viewedAt ?? viewedAt,
                  expiresAt: m.expiresAt ?? targetExpiresAt,
                  status: 'delivered',
                });
                continue;
              }
            }
            nextMsgs.push(m);
          }
          if (tChanged) {
            changed = true;
            next[pid] = { ...thread, messages: nextMsgs };
          } else {
            next[pid] = thread;
          }
        }
        return changed ? next : prev;
      });

      if (shouldDropMedia) {
        revokeRuntimeMedia(id);
        if (canPersistRef.current) {
          void deletePersistedMediaById(id);
        }
      }
    };

    const bus = openSyncBus();
    if (bus) {
      bus.onmessage = (ev) => {
        const msg = ev.data as {
          type?: string;
          id?: string;
          toUsername?: string;
          fromUsername?: string;
          ids?: string[];
          viewedAt?: number;
          expiresAt?: number;
        };
        if (msg?.type === 'mailbox-updated' && msg.toUsername === activeUsername) {
          void deliverMailboxItems();
        } else if (
          msg?.type === 'delivered-ack' &&
          msg.fromUsername === activeUsername &&
          Array.isArray(msg.ids)
        ) {
          markAckDelivered(msg.ids);
        } else if (
          msg?.type === 'img-viewed' &&
          msg.fromUsername === activeUsername &&
          typeof msg.id === 'string'
        ) {
          applySenderImageView(msg.id, msg.viewedAt || Date.now(), msg.expiresAt);
        }
      };
    }

    const unsubscribeGunInbox = subscribeInboxFromGun(activeUsername, async (item) => {
      await ingestDeliveredItems([item]);
    });

    const unsubscribeGunAcks = subscribeAcksFromGun(activeUsername, (msgId) => {
      markAckDelivered([msgId]);
    });

    const unsubscribeGunImgViews = subscribeImageViewsFromGun(activeUsername, (ev) => {
      applySenderImageView(ev.id, ev.viewedAt, ev.expiresAt);
    });

    const onOnline = () => {
      forceGunReconnect();
      void deliverMailboxItems();
      void flushLocalOutboxToGun();
      syncAllAllowedPeersToGun(activeUsername);
      if (isNotificationsActive()) {
        void ensureWebPushSubscription(activeUsername);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          forceGunReconnect();
        }
        void deliverMailboxItems();
        void flushLocalOutboxToGun();
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'MAILBOX_DELIVERED') {
        void deliverMailboxItems();
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      unsubscribeGunInbox();
      unsubscribeGunAcks();
      unsubscribeGunImgViews();
      bus?.close();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [activeUsername, deliverMailboxItems, flushLocalOutboxToGun, ingestDeliveredItems, setThreads]);

  // If the app transitions into standalone/installed mode with existing saved history, merge without losing active chat.
  const prevInstalledRef = useRef(isInstalled);
  useEffect(() => {
    if (!prevInstalledRef.current && isInstalled) {
      const saved = loadSavedThreads();
      setThreads((current) => {
        const merged: Record<string, ChatThread> = { ...saved };
        for (const [id, thread] of Object.entries(current)) {
          for (const m of thread.messages) {
            if (m.kind === 'image') {
              const runtime = getRuntimeMedia(m.id);
              if (runtime) {
                void persistMediaRecord({
                  id: m.id,
                  peerId: id,
                  ownerUsername: currentUserRef.current?.username,
                  blob: runtime.blob,
                  fileName: m.imageName || runtime.fileName,
                  mime: m.imageMime || runtime.blob.type || 'image/jpeg',
                  ts: m.ts,
                });
              }
            }
          }
          const prior = merged[id];
          if (!prior) {
            merged[id] = thread;
          } else {
            const seen = new Set(prior.messages.map((m) => m.id));
            const combined = [...prior.messages];
            for (const msg of thread.messages) {
              if (!seen.has(msg.id)) combined.push(msg);
            }
            combined.sort((a, b) => a.ts - b.ts);
            merged[id] = {
              ...prior,
              peerName: thread.peerName || prior.peerName,
              messages: combined,
              updatedAt: Math.max(prior.updatedAt, thread.updatedAt),
            };
          }
        }
        persistSavedThreads(merged, currentUserRef.current?.username);
        return merged;
      });
    }
    prevInstalledRef.current = isInstalled;
  }, [isInstalled]);

  // Clear unread indicator and translate any pending/stale text messages in the active thread.
  useEffect(() => {
    if (!activePeerId) return;
    setThreads((prev) => {
      const target = prev[activePeerId];
      if (!target || target.unread === 0) return prev;
      return {
        ...prev,
        [activePeerId]: { ...target, unread: 0 },
      };
    });

    const lang = preferredLanguage;
    if (!lang) return;
    const thread = threadsRef.current[activePeerId];
    if (!thread) return;
    for (const msg of thread.messages) {
      if (
        msg.kind !== 'image' &&
        !(msg.kind === 'system' && (lang === 'en' || lang === 'en-roman')) &&
        msg.translatedLang !== lang &&
        !msg.translating &&
        !msg.translationFailed
      ) {
        void runMessageTranslation(activePeerId, msg.id, msg.rawText || msg.text, lang);
      }
    }
  }, [activePeerId, preferredLanguage, runMessageTranslation]);

  const setTypingIndicator = useCallback((peerId: string, active: boolean) => {
    const existingTimer = typingTimersRef.current.get(peerId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      typingTimersRef.current.delete(peerId);
    }
    setTypingPeers((prev) => (Boolean(prev[peerId]) === active ? prev : { ...prev, [peerId]: active }));
    if (active) {
      const timer = window.setTimeout(() => {
        setTypingPeers((prev) => (prev[peerId] ? { ...prev, [peerId]: false } : prev));
        typingTimersRef.current.delete(peerId);
      }, 3500);
      typingTimersRef.current.set(peerId, timer);
    }
  }, []);

  const handlePacket = useCallback(
    (peerId: string, conn: DataConnection, raw: unknown) => {
      if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
      const packet = raw as WirePacket;

      switch (packet.type) {
        case 'hello': {
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = typeof packet.lang === 'string' ? packet.lang : undefined;
          ensureThread(peerId, cleanName || undefined, peerLang, peerUsername);
          if (peerUsername) {
            onMergeUsersRef.current([
              {
                username: peerUsername,
                displayName: cleanName || peerUsername,
                peerId,
                online: true,
                lastSeen: Date.now(),
                lang: peerLang,
              },
            ]);
          }
          break;
        }
        case 'directory-sync': {
          if (Array.isArray(packet.users)) {
            onMergeUsersRef.current(packet.users);
          }
          break;
        }
        case 'profile-update': {
          if (
            typeof packet.oldUsername === 'string' &&
            typeof packet.newUsername === 'string' &&
            typeof packet.eventId === 'string'
          ) {
            applyRemoteProfileUpdate({
              eventId: packet.eventId,
              oldUsername: packet.oldUsername,
              newUsername: packet.newUsername,
              oldPeerId: packet.oldPeerId || peerId,
              newPeerId: packet.newPeerId || `bqr-u-${packet.newUsername}`,
              oldDisplayName: packet.oldDisplayName || packet.oldUsername,
              newDisplayName: packet.newDisplayName || packet.newUsername,
              ts: typeof packet.ts === 'number' ? packet.ts : Date.now(),
            });
          }
          break;
        }
        case 'msg': {
          if (typeof packet.id !== 'string' || typeof packet.text !== 'string') return;
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = getLanguageByCode(typeof packet.lang === 'string' ? packet.lang : undefined)?.code;
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          const isCurrent = activePeerRef.current === peerId;
          const targetLang = preferredLangRef.current;
          const rawIncoming = packet.text;

          setTypingIndicator(peerId, false);
          const alreadyExisted = Boolean(
            threadsRef.current[peerId]?.messages.some((m) => m.id === packet.id)
          );
          let inserted = false;
          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: cleanName || defaultPeerLabel(peerId),
              peerUsername,
              peerLang,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            if (existing.messages.some((m) => m.id === packet.id)) {
              return prev;
            }
            inserted = true;
            const nextMsg: ChatMessage = {
              id: packet.id,
              sender: 'peer',
              rawText: rawIncoming,
              text: rawIncoming,
              translating: Boolean(targetLang),
              ts,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: cleanName || existing.peerName,
                peerUsername: peerUsername || existing.peerUsername,
                peerLang: peerLang || existing.peerLang,
                messages: [...existing.messages, nextMsg],
                updatedAt: ts,
                unread: isCurrent ? 0 : existing.unread + 1,
              },
            };
          });

          const senderLabel =
            cleanName || threadsRef.current[peerId]?.peerName || defaultPeerLabel(peerId);
          if (targetLang && (inserted || !alreadyExisted)) {
            const transPromise = runMessageTranslation(peerId, packet.id, rawIncoming, targetLang);
            void Promise.race([
              transPromise,
              new Promise<string>((r) => window.setTimeout(() => r(rawIncoming), 1400)),
            ]).then((preview) => {
              notifySystemForIncoming(peerId, packet.id, senderLabel, 'text', preview, peerUsername);
            });
          } else if (!alreadyExisted) {
            notifySystemForIncoming(peerId, packet.id, senderLabel, 'text', rawIncoming, peerUsername);
          }

          if (conn.open) {
            const ack: WirePacket = { type: 'ack', id: packet.id };
            conn.send(ack);
          }

          if (
            !isCurrent &&
            isPeerNotificationAllowed(currentUserRef.current?.username ?? null, peerId, peerUsername)
          ) {
            onIncomingNoticeRef.current(peerId, senderLabel);
          }
          break;
        }
        case 'list': {
          if (typeof packet.id !== 'string') return;
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = getLanguageByCode(typeof packet.lang === 'string' ? packet.lang : undefined)?.code;
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          const isCurrent = activePeerRef.current === peerId;
          const cleanItems = sanitizeChecklistItems(packet.items, ts);
          if (cleanItems.length === 0) return;
          const cleanTitle =
            typeof packet.title === 'string' && packet.title.trim()
              ? packet.title.trim().slice(0, 60)
              : undefined;
          const summary = formatChecklistSummaryText(cleanTitle, cleanItems);

          setTypingIndicator(peerId, false);
          const alreadyExisted = Boolean(
            threadsRef.current[peerId]?.messages.some((m) => m.id === packet.id)
          );
          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: cleanName || defaultPeerLabel(peerId),
              peerUsername,
              peerLang,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            if (existing.messages.some((m) => m.id === packet.id)) {
              return prev;
            }
            const nextMsg: ChatMessage = {
              id: packet.id,
              sender: 'peer',
              kind: 'list',
              rawText: summary,
              text: summary,
              listTitle: cleanTitle,
              listItems: cleanItems,
              ts,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: cleanName || existing.peerName,
                peerUsername: peerUsername || existing.peerUsername,
                peerLang: peerLang || existing.peerLang,
                messages: [...existing.messages, nextMsg],
                updatedAt: ts,
                unread: isCurrent ? 0 : existing.unread + 1,
              },
            };
          });

          const senderLabel =
            cleanName || threadsRef.current[peerId]?.peerName || defaultPeerLabel(peerId);
          if (!alreadyExisted) {
            notifySystemForIncoming(
              peerId,
              packet.id,
              senderLabel,
              'text',
              `Sent a list: ${summary}`,
              peerUsername
            );
          }

          if (conn.open) {
            const ack: WirePacket = { type: 'ack', id: packet.id };
            conn.send(ack);
          }

          if (
            !isCurrent &&
            isPeerNotificationAllowed(currentUserRef.current?.username ?? null, peerId, peerUsername)
          ) {
            onIncomingNoticeRef.current(peerId, senderLabel);
          }
          break;
        }
        case 'list-toggle': {
          if (
            typeof packet.id !== 'string' ||
            typeof packet.itemId !== 'string' ||
            typeof packet.checked !== 'boolean'
          ) {
            return;
          }
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          applyChecklistToggle(peerId, packet.id, packet.itemId, packet.checked, ts);
          break;
        }
        case 'img-start': {
          if (typeof packet.id !== 'string' || typeof packet.totalChunks !== 'number') return;
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = getLanguageByCode(typeof packet.lang === 'string' ? packet.lang : undefined)?.code;
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          const isCurrent = activePeerRef.current === peerId;
          const totalChunks = Math.max(1, Math.min(packet.totalChunks, 4000));
          const key = `${peerId}:${packet.id}`;

          incomingMediaRef.current.set(key, {
            peerId,
            meta: packet,
            chunks: new Array<string>(totalChunks),
            received: 0,
          });

          setTypingIndicator(peerId, false);
          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: cleanName || defaultPeerLabel(peerId),
              peerUsername,
              peerLang,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            if (existing.messages.some((m) => m.id === packet.id)) {
              return prev;
            }
            const nextMsg: ChatMessage = {
              id: packet.id,
              sender: 'peer',
              kind: 'image',
              rawText: 'Photo',
              text: 'Photo',
              imageThumb: packet.thumb || undefined,
              imageUrl: packet.thumb || undefined,
              imageName: packet.fileName,
              imageMime: packet.mime,
              imageWidth: packet.width,
              imageHeight: packet.height,
              imageBytes: packet.totalBytes,
              imageSource: packet.source === 'camera' ? 'camera' : 'gallery',
              allowDownload: packet.allowDownload !== false,
              viewDurationSec: typeof packet.viewDurationSec === 'number' ? packet.viewDurationSec : 0,
              protectScreenshot: packet.protectScreenshot !== false,
              transferring: true,
              ts,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: cleanName || existing.peerName,
                peerUsername: peerUsername || existing.peerUsername,
                peerLang: peerLang || existing.peerLang,
                messages: [...existing.messages, nextMsg],
                updatedAt: ts,
                unread: isCurrent ? 0 : existing.unread + 1,
              },
            };
          });

          if (
            !isCurrent &&
            isPeerNotificationAllowed(currentUserRef.current?.username ?? null, peerId, peerUsername)
          ) {
            onIncomingNoticeRef.current(peerId, cleanName || defaultPeerLabel(peerId));
          }
          break;
        }
        case 'img-chunk': {
          if (typeof packet.id !== 'string' || typeof packet.index !== 'number' || typeof packet.data !== 'string') {
            return;
          }
          const buf = incomingMediaRef.current.get(`${peerId}:${packet.id}`);
          if (!buf) return;
          if (packet.index >= 0 && packet.index < buf.chunks.length) {
            if (buf.chunks[packet.index] === undefined) buf.received += 1;
            buf.chunks[packet.index] = packet.data;
          }
          break;
        }
        case 'img-end': {
          if (typeof packet.id !== 'string') return;
          const key = `${peerId}:${packet.id}`;
          const buf = incomingMediaRef.current.get(key);
          incomingMediaRef.current.delete(key);
          if (!buf) return;

          try {
            if (buf.received < buf.meta.totalChunks) {
              throw new Error('Incomplete image chunks');
            }
            const base64 = buf.chunks.join('');
            const blob = base64ToBlob(base64, buf.meta.mime || 'image/jpeg');
            const objectUrl = registerRuntimeMedia(buf.meta.id, blob, buf.meta.fileName);

            if (canPersistRef.current) {
              void persistMediaRecord({
                id: buf.meta.id,
                peerId,
                ownerUsername: currentUserRef.current?.username,
                blob,
                fileName: buf.meta.fileName,
                mime: buf.meta.mime || blob.type || 'image/jpeg',
                ts: buf.meta.ts,
              });
            }

            const isCameraPhoto = buf.meta.source === 'camera';
            const allowDl = buf.meta.allowDownload !== false;
            const autoSaved =
              !isCameraPhoto && allowDl && autoSaveRef.current
                ? enqueueAutoGallerySave(blob, buf.meta.fileName)
                : false;

            setThreads((prev) => {
              const existing = prev[peerId];
              if (!existing) return prev;
              return {
                ...prev,
                [peerId]: {
                  ...existing,
                  messages: existing.messages.map((m) =>
                    m.id === buf.meta.id
                      ? {
                          ...m,
                          imageUrl: objectUrl,
                          imageBytes: blob.size,
                          imageSource: isCameraPhoto ? 'camera' : 'gallery',
                          allowDownload: allowDl,
                          viewDurationSec:
                            typeof buf.meta.viewDurationSec === 'number'
                              ? buf.meta.viewDurationSec
                              : m.viewDurationSec,
                          protectScreenshot: buf.meta.protectScreenshot !== false,
                          transferring: false,
                          transferFailed: false,
                          savedToDevice: autoSaved || m.savedToDevice,
                        }
                      : m
                  ),
                },
              };
            });

            if (conn.open) {
              const ack: WirePacket = { type: 'ack', id: buf.meta.id };
              conn.send(ack);
            }

            const imgSenderName =
              buf.meta.name?.trim() ||
              threadsRef.current[peerId]?.peerName ||
              defaultPeerLabel(peerId);
            const imgSenderUsername =
              typeof buf.meta.username === 'string'
                ? buf.meta.username.trim().toLowerCase()
                : threadsRef.current[peerId]?.peerUsername;
            notifySystemForIncoming(
              peerId,
              buf.meta.id,
              imgSenderName,
              'image',
              'Sent you a photo',
              imgSenderUsername
            );
          } catch {
            setThreads((prev) => {
              const existing = prev[peerId];
              if (!existing) return prev;
              return {
                ...prev,
                [peerId]: {
                  ...existing,
                  messages: existing.messages.map((m) =>
                    m.id === buf.meta.id ? { ...m, transferring: false, transferFailed: true } : m
                  ),
                },
              };
            });
          }
          break;
        }
        case 'img-viewed': {
          if (typeof packet.id !== 'string' || typeof packet.viewedAt !== 'number') return;
          void removeOutboxItemById(packet.id);
          const now = Date.now();
          let dropImmediate = false;

          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            let changed = false;
            const nextMsgs: ChatMessage[] = [];
            for (const m of existing.messages) {
              if (m.id === packet.id && m.kind === 'image' && m.sender === 'me') {
                const dur =
                  typeof m.viewDurationSec === 'number' && m.viewDurationSec > 0
                    ? m.viewDurationSec
                    : 0;
                const targetExpiresAt =
                  typeof packet.expiresAt === 'number' && packet.expiresAt > 0
                    ? packet.expiresAt
                    : dur > 0
                      ? packet.viewedAt + dur * 1000
                      : undefined;
                if (typeof targetExpiresAt === 'number' && targetExpiresAt <= now) {
                  changed = true;
                  dropImmediate = true;
                  continue;
                }
                changed = true;
                nextMsgs.push({
                  ...m,
                  viewedAt: m.viewedAt ?? packet.viewedAt,
                  expiresAt: m.expiresAt ?? targetExpiresAt,
                  status: 'delivered',
                });
                continue;
              }
              nextMsgs.push(m);
            }
            if (!changed) return prev;
            return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
          });

          if (dropImmediate) {
            revokeRuntimeMedia(packet.id);
            if (canPersistRef.current) {
              void deletePersistedMediaById(packet.id);
            }
          }
          break;
        }
        case 'ack': {
          if (typeof packet.id !== 'string') return;
          void removeOutboxItemById(packet.id);
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            let changed = false;
            const nextMsgs = existing.messages.map((m) => {
              if (m.id === packet.id && m.status !== 'delivered') {
                changed = true;
                return { ...m, status: 'delivered' as const };
              }
              return m;
            });
            if (!changed) return prev;
            return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
          });
          break;
        }
        case 'delete': {
          if (typeof packet.id !== 'string') return;
          revokeRuntimeMedia(packet.id);
          if (canPersistRef.current) {
            void deletePersistedMediaById(packet.id);
          }
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            const filtered = existing.messages.filter((m) => m.id !== packet.id);
            if (filtered.length === existing.messages.length) return prev;
            return { ...prev, [peerId]: { ...existing, messages: filtered } };
          });
          break;
        }
        case 'clear': {
          const existingThread = threadsRef.current[peerId];
          if (existingThread) {
            for (const m of existingThread.messages) {
              if (m.kind === 'image') revokeRuntimeMedia(m.id);
            }
          }
          if (canPersistRef.current) {
            void deletePersistedMediaByPeer(peerId);
          }
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing || existing.messages.length === 0) return prev;
            return { ...prev, [peerId]: { ...existing, messages: [], unread: 0 } };
          });
          break;
        }
        case 'typing': {
          setTypingIndicator(peerId, Boolean(packet.active));
          break;
        }
      }
    },
    [applyChecklistToggle, applyRemoteProfileUpdate, ensureThread, notifySystemForIncoming, runMessageTranslation, setThreads, setTypingIndicator]
  );

  const waitForChannelDrain = useCallback(async (conn: DataConnection): Promise<boolean> => {
    const dc = (conn as unknown as { dataChannel?: RTCDataChannel }).dataChannel;
    if (!dc) return conn.open;
    let spins = 0;
    const isCongested = () => {
      const peerBuf = (conn as unknown as { bufferSize?: number }).bufferSize ?? 0;
      return dc.bufferedAmount > 128 * 1024 || peerBuf > 8;
    };
    while (conn.open && dc.readyState === 'open' && isCongested() && spins < 800) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 16);
        try {
          dc.bufferedAmountLowThreshold = 64 * 1024;
          const onLow = () => {
            window.clearTimeout(timer);
            dc.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          dc.addEventListener('bufferedamountlow', onLow, { once: true });
        } catch {
          // Fallback to timeout only
        }
      });
      spins += 1;
    }
    return conn.open && dc.readyState === 'open';
  }, []);

  const dispatchImagePayload = useCallback(
    async (
      peerId: string,
      conn: DataConnection,
      item: {
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
        source: ImageSource;
        allowDownload: boolean;
        viewDurationSec: number;
        protectScreenshot: boolean;
      }
    ) => {
      if (!isConnHealthy(conn)) {
        const queued = pendingImageQueueRef.current.get(peerId) ?? [];
        queued.push(item);
        pendingImageQueueRef.current.set(peerId, queued);
        return;
      }

      try {
        const base64 = await blobToBase64(item.blob);
        const chunks = sliceIntoChunks(base64, IMAGE_CHUNK_CHARS);

        if (!(await waitForChannelDrain(conn))) {
          const queued = pendingImageQueueRef.current.get(peerId) ?? [];
          queued.push(item);
          pendingImageQueueRef.current.set(peerId, queued);
          return;
        }

        const startPacket: WirePacket = {
          type: 'img-start',
          id: item.id,
          ts: item.ts,
          name: displayNameRef.current.trim() || undefined,
          username: currentUserRef.current?.username,
          lang: preferredLangRef.current || undefined,
          fileName: item.fileName,
          mime: item.mime,
          width: item.width,
          height: item.height,
          totalBytes: item.blob.size,
          totalChunks: chunks.length,
          thumb: item.thumb || undefined,
          source: item.source,
          allowDownload: item.allowDownload,
          viewDurationSec: item.viewDurationSec,
          protectScreenshot: item.protectScreenshot,
        };
        conn.send(startPacket);

        for (let i = 0; i < chunks.length; i++) {
          if (!(await waitForChannelDrain(conn))) {
            const queued = pendingImageQueueRef.current.get(peerId) ?? [];
            queued.push(item);
            pendingImageQueueRef.current.set(peerId, queued);
            return;
          }
          const chunkPkt: WirePacket = {
            type: 'img-chunk',
            id: item.id,
            index: i,
            data: chunks[i],
          };
          conn.send(chunkPkt);
          if (i % 12 === 11) {
            await new Promise<void>((r) => window.setTimeout(r, 0));
          }
        }

        if (!isConnHealthy(conn)) {
          const queued = pendingImageQueueRef.current.get(peerId) ?? [];
          queued.push(item);
          pendingImageQueueRef.current.set(peerId, queued);
          return;
        }
        const endPacket: WirePacket = { type: 'img-end', id: item.id };
        conn.send(endPacket);

        setThreads((prev) => {
          const existing = prev[peerId];
          if (!existing) return prev;
          return {
            ...prev,
            [peerId]: {
              ...existing,
              messages: existing.messages.map((m) =>
                m.id === item.id
                  ? {
                      ...m,
                      transferring: false,
                      status: m.status === 'sending' ? 'sent' : m.status,
                    }
                  : m
              ),
            },
          };
        });
      } catch {
        if (!isConnHealthy(conn)) {
          const queued = pendingImageQueueRef.current.get(peerId) ?? [];
          if (!queued.some((q) => q.id === item.id)) {
            queued.push(item);
            pendingImageQueueRef.current.set(peerId, queued);
          }
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: existing.messages.map((m) =>
                  m.id === item.id ? { ...m, transferring: false, status: 'sending' } : m
                ),
              },
            };
          });
          return;
        }
        setThreads((prev) => {
          const existing = prev[peerId];
          if (!existing) return prev;
          return {
            ...prev,
            [peerId]: {
              ...existing,
              messages: existing.messages.map((m) =>
                m.id === item.id ? { ...m, transferring: false, transferFailed: true } : m
              ),
            },
          };
        });
      }
    },
    [setThreads, waitForChannelDrain]
  );

  const enqueueImageTransfer = useCallback(
    (
      peerId: string,
      item: {
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
        source: ImageSource;
        allowDownload: boolean;
        viewDurationSec: number;
        protectScreenshot: boolean;
      }
    ) => {
      const prevChain = imageSendChainRef.current.get(peerId) ?? Promise.resolve();
      const nextChain = prevChain
        .catch(() => {})
        .then(async () => {
          const conn = connsRef.current.get(peerId);
          if (!conn || !isConnHealthy(conn)) {
            const queued = pendingImageQueueRef.current.get(peerId) ?? [];
            if (!queued.some((q) => q.id === item.id)) {
              queued.push(item);
              pendingImageQueueRef.current.set(peerId, queued);
            }
            return;
          }
          await dispatchImagePayload(peerId, conn, item);
        });
      imageSendChainRef.current.set(peerId, nextChain);
    },
    [dispatchImagePayload]
  );

  const flushQueue = useCallback(
    (peerId: string, conn: DataConnection) => {
      const queued = pendingQueueRef.current.get(peerId);
      if (queued && queued.length > 0 && isConnHealthy(conn)) {
        pendingQueueRef.current.delete(peerId);
        const sentIds = new Set<string>();
        const remaining: WirePacket[] = [];
        for (const pkt of queued) {
          try {
            if (!isConnHealthy(conn)) {
              remaining.push(pkt);
              continue;
            }
            conn.send(pkt);
            if (pkt.type === 'msg' || pkt.type === 'list') sentIds.add(pkt.id);
          } catch {
            remaining.push(pkt);
          }
        }
        if (remaining.length > 0) {
          pendingQueueRef.current.set(peerId, remaining);
        }
        if (sentIds.size > 0) {
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: existing.messages.map((m) =>
                  sentIds.has(m.id) && m.status === 'sending' ? { ...m, status: 'sent' } : m
                ),
              },
            };
          });
        }
      }

      const queuedImages = pendingImageQueueRef.current.get(peerId);
      if (queuedImages && queuedImages.length > 0 && isConnHealthy(conn)) {
        pendingImageQueueRef.current.delete(peerId);
        for (const imgItem of queuedImages) {
          enqueueImageTransfer(peerId, imgItem);
        }
      }
    },
    [enqueueImageTransfer, setThreads]
  );

  const attachConnection = useCallback(
    (conn: DataConnection, isIncoming: boolean) => {
      const peerId = conn.peer;
      const meta = (conn.metadata && typeof conn.metadata === 'object'
        ? conn.metadata
        : {}) as { name?: string };
      const remoteName = typeof meta.name === 'string' ? meta.name.trim().slice(0, 28) : undefined;

      const previous = connsRef.current.get(peerId);
      if (previous && previous !== conn) {
        // Never let a stale/zombie connection block a fresh incoming dial from a reconnecting peer.
        if (!isIncoming && isConnHealthy(previous)) {
          conn.close();
          return;
        }
        previous.removeAllListeners();
        try {
          previous.close();
        } catch {
          // Ignore close errors
        }
      }

      connCreatedAtRef.current.set(conn, Date.now());
      connsRef.current.set(peerId, conn);
      pendingDialsRef.current.delete(peerId);
      ensureThread(peerId, remoteName);
      setErrorHints((prev) => {
        if (!prev[peerId]) return prev;
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
      setConnState(peerId, isConnHealthy(conn) ? 'connected' : 'connecting');

      const failIncompleteIncoming = () => {
        const failedIds = new Set<string>();
        incomingMediaRef.current.forEach((val, key) => {
          if (val.peerId === peerId) {
            failedIds.add(val.meta.id);
            incomingMediaRef.current.delete(key);
          }
        });
        if (failedIds.size > 0) {
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: existing.messages.map((m) =>
                  failedIds.has(m.id) ? { ...m, transferring: false, transferFailed: true } : m
                ),
              },
            };
          });
        }
      };

      const markClosed = () => {
        if (connsRef.current.get(peerId) !== conn) return;
        connsRef.current.delete(peerId);
        failIncompleteIncoming();
        setTypingIndicator(peerId, false);
        setConnState(peerId, 'disconnected');
      };

      // Monitor underlying RTCPeerConnection so half-open zombie connections tear down fast.
      const attachPcWatcher = () => {
        const pc = (conn as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
        if (!pc) return;
        const onPcChange = () => {
          if (
            pc.iceConnectionState === 'failed' ||
            pc.iceConnectionState === 'closed' ||
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed'
          ) {
            pc.removeEventListener('iceconnectionstatechange', onPcChange);
            pc.removeEventListener('connectionstatechange', onPcChange);
            try {
              conn.close();
            } catch {
              // Ignore
            }
            markClosed();
          }
        };
        pc.addEventListener('iceconnectionstatechange', onPcChange);
        pc.addEventListener('connectionstatechange', onPcChange);
      };

      const onOpen = () => {
        if (connsRef.current.get(peerId) !== conn) return;
        attachPcWatcher();
        setConnState(peerId, 'connected');
        const hello: WirePacket = {
          type: 'hello',
          name: displayNameRef.current.trim(),
          username: currentUserRef.current?.username,
          lang: preferredLangRef.current || undefined,
        };
        try {
          conn.send(hello);
          const snapshot = getDirectorySnapshotRef.current();
          if (snapshot.length > 0) {
            const syncPkt: WirePacket = {
              type: 'directory-sync',
              users: snapshot.slice(0, 200),
            };
            conn.send(syncPkt);
          }
        } catch {
          // Will be handled by close/error if transport dropped immediately
        }
        flushQueue(peerId, conn);
      };

      if (isConnHealthy(conn)) {
        onOpen();
      } else {
        conn.on('open', onOpen);
      }

      conn.on('data', (data) => {
        handlePacket(peerId, conn, data);
      });

      conn.on('close', markClosed);

      conn.on('error', () => {
        if (connsRef.current.get(peerId) !== conn) return;
        connsRef.current.delete(peerId);
        failIncompleteIncoming();
        setTypingIndicator(peerId, false);
        setConnState(peerId, 'error');
        setErrorHints((prev) => ({
          ...prev,
          [peerId]: 'Could not reach this device. Make sure BlinkQR is open on their screen.',
        }));
      });

      if (
        isIncoming &&
        activePeerRef.current !== peerId &&
        isPeerNotificationAllowed(currentUserRef.current?.username ?? null, peerId)
      ) {
        onIncomingNoticeRef.current(peerId, remoteName || defaultPeerLabel(peerId));
      }
    },
    [ensureThread, flushQueue, handlePacket, setConnState, setThreads, setTypingIndicator]
  );

  const connectToPeer = useCallback(
    (peerId: string, preferredName?: string, peerUsername?: string) => {
      if (!peerId || peerId === ownPeerId || isSelfChat(peerId)) return;
      ensureThread(peerId, preferredName, undefined, peerUsername);
      setErrorHints((prev) => {
        if (!prev[peerId]) return prev;
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });

      const existing = connsRef.current.get(peerId);
      if (existing && isConnHealthy(existing)) {
        setConnState(peerId, 'connected');
        flushQueue(peerId, existing);
        return;
      }

      if (existing) {
        const pc = (existing as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
        const pcBad =
          pc &&
          (pc.iceConnectionState === 'failed' ||
            pc.iceConnectionState === 'closed' ||
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed');
        const createdAt = connCreatedAtRef.current.get(existing) ?? 0;
        if (!existing.open && !pcBad && Date.now() - createdAt < 8000) {
          setConnState(peerId, 'connecting');
          return;
        }
        existing.removeAllListeners();
        try {
          existing.close();
        } catch {
          // Ignore close error on stale connection
        }
        connsRef.current.delete(peerId);
      }

      const peer = peerRef.current;
      if (!peer || peer.destroyed || !peer.open) {
        pendingDialsRef.current.add(peerId);
        setConnState(peerId, 'connecting');
        if (peer && !peer.destroyed && peer.disconnected && navigator.onLine) {
          try {
            peer.reconnect();
          } catch {
            // Handled by peer lifecycle effect
          }
        }
        return;
      }

      try {
        pendingDialsRef.current.delete(peerId);
        setConnState(peerId, 'connecting');
        const conn = peer.connect(peerId, {
          reliable: true,
          serialization: 'json',
          metadata: { name: displayNameRef.current.trim() },
        });
        attachConnection(conn, false);
      } catch {
        setConnState(peerId, 'error');
        setErrorHints((prev) => ({
          ...prev,
          [peerId]: 'Connection failed to start. Tap retry to try again.',
        }));
      }
    },
    [attachConnection, ensureThread, flushQueue, ownPeerId, setConnState]
  );

  connectToPeerRef.current = connectToPeer;

  const redialPendingPeers = useCallback(() => {
    const peer = peerRef.current;
    if (!peer || peer.destroyed || !peer.open || !navigator.onLine) return;
    const targets = new Set<string>();
    pendingDialsRef.current.forEach((pid) => targets.add(pid));
    pendingQueueRef.current.forEach((pkts, pid) => {
      if (pkts.length > 0) targets.add(pid);
    });
    pendingImageQueueRef.current.forEach((imgs, pid) => {
      if (imgs.length > 0) targets.add(pid);
    });
    const currentActive = activePeerRef.current;
    if (currentActive && currentActive !== ownPeerId) {
      const existing = connsRef.current.get(currentActive);
      if (!isConnHealthy(existing)) {
        const hasPendingMsgs = threadsRef.current[currentActive]?.messages.some(
          (m) => m.sender === 'me' && m.status === 'sending'
        );
        if (hasPendingMsgs) {
          targets.add(currentActive);
        }
      }
    }
    targets.forEach((pid) => {
      if (pid && pid !== ownPeerId) {
        connectToPeer(pid);
      }
    });
  }, [connectToPeer, ownPeerId]);

  // Initialize PeerJS instance whenever ownPeerId or peerEpoch changes.
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let unavailableTimer: number | null = null;

    setNodeStatus(navigator.onLine ? 'initializing' : 'offline');

    const peer = new Peer(ownPeerId, {
      config: { iceServers: ICE_SERVERS },
      pingInterval: 5000,
    });
    peerRef.current = peer;

    peer.on('open', () => {
      if (disposed) return;
      unavailableRetryRef.current = 0;
      setNodeStatus('ready');

      const targets = new Set<string>(pendingDialsRef.current);
      pendingDialsRef.current.clear();
      pendingQueueRef.current.forEach((pkts, pid) => {
        if (pkts.length > 0) targets.add(pid);
      });
      pendingImageQueueRef.current.forEach((imgs, pid) => {
        if (imgs.length > 0) targets.add(pid);
      });
      if (activePeerRef.current && activePeerRef.current !== ownPeerId) {
        targets.add(activePeerRef.current);
      }

      targets.forEach((targetId) => {
        if (!targetId || targetId === ownPeerId) return;
        const existing = connsRef.current.get(targetId);
        if (isConnHealthy(existing)) return;
        setConnState(targetId, 'connecting');
        const conn = peer.connect(targetId, {
          reliable: true,
          serialization: 'json',
          metadata: { name: displayNameRef.current.trim() },
        });
        attachConnection(conn, false);
      });
    });

    peer.on('connection', (conn) => {
      if (disposed) {
        conn.close();
        return;
      }
      attachConnection(conn, true);
    });

    peer.on('disconnected', () => {
      if (disposed) return;
      setNodeStatus(navigator.onLine ? 'initializing' : 'offline');
      if (navigator.onLine && !peer.destroyed) {
        if (reconnectTimer) window.clearTimeout(reconnectTimer);
        reconnectTimer = window.setTimeout(() => {
          if (!disposed && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              setPeerEpoch((n) => n + 1);
            }
          }
        }, 2000);
      }
    });

    peer.on('error', (err) => {
      if (disposed) return;
      if (err.type === 'peer-unavailable') {
        const match = err.message?.match(/peer\s+([a-zA-Z0-9_-]+)/i);
        const targetId = match?.[1] || activePeerRef.current;
        if (targetId) {
          const existing = connsRef.current.get(targetId);
          if (existing && !isConnHealthy(existing)) {
            existing.removeAllListeners();
            try {
              existing.close();
            } catch {
              // Ignore
            }
            connsRef.current.delete(targetId);
          }
          setConnState(targetId, 'disconnected');
          const hasQueued =
            Boolean(pendingQueueRef.current.get(targetId)?.length) ||
            Boolean(pendingImageQueueRef.current.get(targetId)?.length);
          setErrorHints((prev) => ({
            ...prev,
            [targetId]: hasQueued
              ? 'Recipient is offline — messages & photos queued and will deliver when they come online.'
              : 'This person is currently offline. Messages will queue for delivery.',
          }));
          const oldUname = peerIdToUsername(targetId);
          if (oldUname) {
            void fetchUserRedirectFromGun(oldUname).then((redirect) => {
              if (!disposed && redirect && redirect.newPeerId && redirect.newPeerId !== targetId) {
                const existingThread = threadsRef.current[targetId];
                applyRemoteProfileUpdate({
                  eventId: `redirect-${oldUname}-${redirect.newUsername}-${redirect.ts}`,
                  oldUsername: oldUname,
                  newUsername: redirect.newUsername,
                  oldPeerId: targetId,
                  newPeerId: redirect.newPeerId,
                  oldDisplayName: existingThread?.peerName || `@${oldUname}`,
                  newDisplayName: redirect.newDisplayName || `@${redirect.newUsername}`,
                  ts: redirect.ts,
                });
              }
            });
          }
        }
        return;
      }
      if (err.type === 'unavailable-id') {
        if (currentUserRef.current) {
          // Signaling server may take a moment to release deterministic username ID after account deletion/re-creation.
          if (unavailableRetryRef.current < 6) {
            const attempt = unavailableRetryRef.current;
            unavailableRetryRef.current += 1;
            setNodeStatus('initializing');
            if (unavailableTimer) window.clearTimeout(unavailableTimer);
            unavailableTimer = window.setTimeout(() => {
              if (!disposed) {
                setPeerEpoch((n) => n + 1);
              }
            }, 1000 + attempt * 800);
          } else {
            setNodeStatus('error');
          }
          return;
        }
        // Guest mode: assign a fresh random ID so signaling works immediately.
        const fresh = generatePeerId(isGuestSession);
        if (!isGuestSession) saveOwnPeerId(fresh);
        setGuestPeerId(fresh);
        return;
      }
      if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        if (navigator.onLine) {
          setNodeStatus('initializing');
          if (reconnectTimer) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(() => {
            if (!disposed) {
              if (!peer.destroyed && peer.disconnected) {
                try {
                  peer.reconnect();
                  return;
                } catch {
                  // Recreate peer below
                }
              }
              setPeerEpoch((n) => n + 1);
            }
          }, 3000);
        } else {
          setNodeStatus('offline');
        }
      }
    });

    const handleOnline = () => {
      if (disposed) return;
      if (!peer.destroyed) {
        if (peer.disconnected) {
          setNodeStatus('initializing');
          try {
            peer.reconnect();
          } catch {
            setPeerEpoch((n) => n + 1);
          }
        } else if (peer.open) {
          setNodeStatus('ready');
          redialPendingPeers();
        }
      } else {
        setPeerEpoch((n) => n + 1);
      }
    };

    const handlePageHide = () => {
      connsRef.current.forEach((c) => {
        try {
          c.close();
        } catch {
          // Ignore close errors on unload
        }
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (unavailableTimer) window.clearTimeout(unavailableTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pagehide', handlePageHide);
      connsRef.current.forEach((c) => {
        c.removeAllListeners();
        try {
          c.close();
        } catch {
          // Ignore
        }
      });
      connsRef.current.clear();
      typingTimersRef.current.forEach((t) => window.clearTimeout(t));
      typingTimersRef.current.clear();
      peer.removeAllListeners();
      try {
        peer.disconnect();
      } catch {
        // Ignore
      }
      peer.destroy();
      peerRef.current = null;
    };
  }, [ownPeerId, peerEpoch, isGuestSession, attachConnection, redialPendingPeers, setConnState]);

  // Periodically retry dialing peers with unsent offline/P2P queued chats or images.
  useEffect(() => {
    if (nodeStatus !== 'ready') return;
    const timer = window.setInterval(() => {
      redialPendingPeers();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [nodeStatus, redialPendingPeers]);

  const sendMessage = useCallback(
    (peerId: string, rawInput: string) => {
      const rawText = rawInput.trim();
      const targetLang = preferredLangRef.current || 'en';
      if (!rawText) return;

      const id = generateMessageId();
      const ts = Date.now();
      const isSelf = isSelfChat(peerId);
      const conn = isSelf ? undefined : connsRef.current.get(peerId);
      const isOpen = Boolean(conn && isConnHealthy(conn));

      const newMsg: ChatMessage = {
        id,
        sender: 'me',
        rawText,
        text: rawText,
        translating: !isSelf,
        ts,
        status: isSelf ? 'delivered' : isOpen ? 'sent' : 'sending',
      };

      setThreads((prev) => {
        const existing =
          prev[peerId] ??
          (isSelf
            ? createSelfThread()
            : {
                peerId,
                peerName: defaultPeerLabel(peerId),
                peerUsername: peerIdToUsername(peerId) || undefined,
                messages: [],
                updatedAt: ts,
                unread: 0,
              });
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: [...existing.messages, newMsg],
            updatedAt: ts,
          },
        };
      });

      if (isSelf) return;

      void runMessageTranslation(peerId, id, rawText, targetLang);

      const packet: WirePacket = {
        type: 'msg',
        id,
        text: rawText,
        ts,
        name: displayNameRef.current.trim() || undefined,
        username: currentUserRef.current?.username,
        lang: targetLang,
      };

      // Persist to both local IndexedDB mailbox and decentralized GunDB relay inbox
      // so messages deliver instantly across devices even when recipient is offline or sender deletes account.
      const targetUsername =
        threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
      const senderUser = currentUserRef.current;
      if (targetUsername && senderUser) {
        const mailboxItem: MailboxItem = {
          id,
          toUsername: targetUsername,
          toPeerId: peerId,
          fromUsername: senderUser.username,
          fromDisplayName: senderUser.displayName,
          fromPeerId: ownPeerId,
          fromLang: targetLang,
          kind: 'text',
          text: rawText,
          ts,
          delivered: false,
        };
        void enqueueMailboxItem(mailboxItem).then(() => {
          postSyncBusEvent({
            type: 'mailbox-updated',
            toUsername: targetUsername,
            fromUsername: senderUser.username,
            ts,
          });
        });
        void pushMailboxItemToGun(mailboxItem);
        void sendRemoteWebPush({
          toUsername: targetUsername,
          fromUsername: senderUser.username,
          title: senderUser.displayName || `@${senderUser.username}`,
          body: rawText,
          peerId: ownPeerId,
          kind: 'text',
        });
      }

      if (conn && isOpen) {
        try {
          conn.send(packet);
          return;
        } catch {
          // Fall through to queue + redial if transport failed on send
        }
      }

      const list = pendingQueueRef.current.get(peerId) ?? [];
      list.push(packet);
      pendingQueueRef.current.set(peerId, list);
      connectToPeer(peerId);
    },
    [connectToPeer, ownPeerId, runMessageTranslation, setThreads]
  );

  const sendChecklist = useCallback(
    (peerId: string, rawTitle: string, rawItems: ChecklistItem[]) => {
      const ts = Date.now();
      const cleanTitle = rawTitle.trim().slice(0, 60);
      const cleanItems = sanitizeChecklistItems(rawItems, ts);
      if (cleanItems.length === 0) return;

      const id = generateMessageId();
      const summary = formatChecklistSummaryText(cleanTitle || undefined, cleanItems);
      const targetLang = preferredLangRef.current || 'en';
      const isSelf = isSelfChat(peerId);
      const conn = isSelf ? undefined : connsRef.current.get(peerId);
      const isOpen = Boolean(conn && isConnHealthy(conn));

      const newMsg: ChatMessage = {
        id,
        sender: 'me',
        kind: 'list',
        rawText: summary,
        text: summary,
        listTitle: cleanTitle || undefined,
        listItems: cleanItems,
        ts,
        status: isSelf ? 'delivered' : isOpen ? 'sent' : 'sending',
      };

      setThreads((prev) => {
        const existing =
          prev[peerId] ??
          (isSelf
            ? createSelfThread()
            : {
                peerId,
                peerName: defaultPeerLabel(peerId),
                peerUsername: peerIdToUsername(peerId) || undefined,
                messages: [],
                updatedAt: ts,
                unread: 0,
              });
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: [...existing.messages, newMsg],
            updatedAt: ts,
          },
        };
      });

      if (isSelf) return;

      const packet: WirePacket = {
        type: 'list',
        id,
        title: cleanTitle || undefined,
        items: cleanItems,
        ts,
        name: displayNameRef.current.trim() || undefined,
        username: currentUserRef.current?.username,
        lang: targetLang,
      };

      const targetUsername =
        threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
      const senderUser = currentUserRef.current;
      if (targetUsername && senderUser) {
        const mailboxItem: MailboxItem = {
          id,
          toUsername: targetUsername,
          toPeerId: peerId,
          fromUsername: senderUser.username,
          fromDisplayName: senderUser.displayName,
          fromPeerId: ownPeerId,
          fromLang: targetLang,
          kind: 'list',
          text: summary,
          listTitle: cleanTitle || undefined,
          listItems: cleanItems,
          ts,
          delivered: false,
        };
        void enqueueMailboxItem(mailboxItem).then(() => {
          postSyncBusEvent({
            type: 'mailbox-updated',
            toUsername: targetUsername,
            fromUsername: senderUser.username,
            ts,
          });
        });
        void pushMailboxItemToGun(mailboxItem);
        void sendRemoteWebPush({
          toUsername: targetUsername,
          fromUsername: senderUser.username,
          title: senderUser.displayName || `@${senderUser.username}`,
          body: `Sent a list: ${summary}`,
          peerId: ownPeerId,
          kind: 'text',
        });
      }

      if (conn && isOpen) {
        try {
          conn.send(packet);
          return;
        } catch {
          // Fall through to queue + redial
        }
      }

      const list = pendingQueueRef.current.get(peerId) ?? [];
      list.push(packet);
      pendingQueueRef.current.set(peerId, list);
      connectToPeer(peerId);
    },
    [connectToPeer, ownPeerId, setThreads]
  );

  const toggleChecklistItem = useCallback(
    (peerId: string, messageId: string, itemId: string) => {
      const msg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
      if (!msg || msg.kind !== 'list' || !Array.isArray(msg.listItems)) return;
      const isSelf = isSelfChat(peerId);
      // In 1-on-1 chats, only the recipient can tick/untick a received list; sender views progress read-only.
      // In Self Chat, the user can tick/untick freely.
      if (!isSelf && msg.sender === 'me') return;
      const targetItem = msg.listItems.find((it) => it.id === itemId);
      if (!targetItem) return;

      const nextChecked = !targetItem.checked;
      const ts = Math.max(Date.now(), (targetItem.updatedAt ?? 0) + 1);

      applyChecklistToggle(peerId, messageId, itemId, nextChecked, ts);
      if (isSelf) return;

      const packet: WirePacket = {
        type: 'list-toggle',
        id: messageId,
        itemId,
        checked: nextChecked,
        ts,
      };

      const targetUsername =
        threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
      const senderUser = currentUserRef.current;
      if (targetUsername && senderUser) {
        const mailboxItem: MailboxItem = {
          id: `${generateMessageId()}-${targetUsername}`,
          toUsername: targetUsername,
          toPeerId: peerId,
          fromUsername: senderUser.username,
          fromDisplayName: senderUser.displayName,
          fromPeerId: ownPeerId,
          kind: 'list-toggle',
          text: '',
          listTargetMsgId: messageId,
          listItemId: itemId,
          listChecked: nextChecked,
          ts,
          delivered: false,
        };
        void enqueueMailboxItem(mailboxItem).then(() => {
          postSyncBusEvent({
            type: 'mailbox-updated',
            toUsername: targetUsername,
            fromUsername: senderUser.username,
            ts,
          });
        });
        void pushMailboxItemToGun(mailboxItem);
      }

      const conn = connsRef.current.get(peerId);
      if (conn && isConnHealthy(conn)) {
        try {
          conn.send(packet);
          return;
        } catch {
          // Fall through to queue + redial
        }
      }

      const existingQueue = pendingQueueRef.current.get(peerId) ?? [];
      const filteredQueue = existingQueue.filter(
        (pkt) => !(pkt.type === 'list-toggle' && pkt.id === messageId && pkt.itemId === itemId)
      );
      filteredQueue.push(packet);
      pendingQueueRef.current.set(peerId, filteredQueue);
      connectToPeer(peerId);
    },
    [applyChecklistToggle, connectToPeer, ownPeerId]
  );

  const setPreferredLanguage = useCallback(
    (langCode: string) => {
      const valid = getLanguageByCode(langCode)?.code;
      if (!valid) return;
      preferredLangRef.current = valid;
      setPreferredLanguageState(valid);
      savePreferredLanguage(valid, canPersistRef.current);

      const hello: WirePacket = {
        type: 'hello',
        name: displayNameRef.current.trim(),
        username: currentUserRef.current?.username,
        lang: valid,
      };
      connsRef.current.forEach((conn) => {
        if (isConnHealthy(conn)) conn.send(hello);
      });

      const currentPeer = activePeerRef.current;
      if (currentPeer) {
        const thread = threadsRef.current[currentPeer];
        if (thread) {
          for (const msg of thread.messages) {
            if (
              msg.kind !== 'image' &&
              msg.kind !== 'list' &&
              !(msg.kind === 'system' && (valid === 'en' || valid === 'en-roman')) &&
              msg.translatedLang !== valid
            ) {
              void runMessageTranslation(currentPeer, msg.id, msg.rawText || msg.text, valid);
            }
          }
        }
      }
    },
    [runMessageTranslation]
  );

  const sendImages = useCallback(
    async (peerId: string, files: File[], source: ImageSource = 'gallery') => {
      if (files.length === 0) return;

      const imageFiles = files.filter(
        (f) =>
          f.type.startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)
      );
      if (imageFiles.length === 0) return;

      const senderSnapshot = currentUserRef.current;
      const senderPeerIdSnapshot = ownPeerId;
      const senderLangSnapshot = preferredLangRef.current || undefined;
      const isSelf = isSelfChat(peerId);
      const targetUsernameSnapshot = isSelf
        ? null
        : threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
      const canPersistSnapshot = canPersistRef.current;
      const policySnapshot = imagePrivacyRef.current;

      if (!isSelf) {
        const conn = connsRef.current.get(peerId);
        if (!isConnHealthy(conn)) {
          connectToPeer(peerId);
        }
      }

      // Parallelize decoding/compression (2 workers) while committing & writing to IndexedDB in order.
      const preparedSlots = new Array<Awaited<ReturnType<typeof prepareImageForSend>> | null>(
        imageFiles.length
      ).fill(null);
      const failedSlots = new Array<boolean>(imageFiles.length).fill(false);
      let nextCommit = 0;
      let cursor = 0;
      const baseTs = Date.now();
      let commitChain = Promise.resolve();

      const processOrderedCommits = async () => {
        while (nextCommit < imageFiles.length) {
          if (failedSlots[nextCommit]) {
            nextCommit += 1;
            continue;
          }
          const prep = preparedSlots[nextCommit];
          if (!prep) break;

          const slotIndex = nextCommit;
          nextCommit += 1;

          const id = generateMessageId();
          const ts = baseTs + slotIndex;
          const runtimeUrl = registerRuntimeMedia(id, prep.blob, prep.fileName);

          if (canPersistSnapshot) {
            await persistMediaRecord({
              id,
              peerId,
              ownerUsername: senderSnapshot?.username,
              blob: prep.blob,
              fileName: prep.fileName,
              mime: prep.mime,
              ts,
            });
          }

          const activeConn = isSelf ? undefined : connsRef.current.get(peerId);
          const openNow = isConnHealthy(activeConn);
          const newMsg: ChatMessage = {
            id,
            sender: 'me',
            kind: 'image',
            rawText: 'Photo',
            text: 'Photo',
            imageUrl: runtimeUrl,
            imageThumb: prep.thumbDataUrl || undefined,
            imageName: prep.fileName,
            imageMime: prep.mime,
            imageWidth: prep.width,
            imageHeight: prep.height,
            imageBytes: prep.blob.size,
            imageSource: source,
            allowDownload: isSelf ? true : policySnapshot.allowDownload,
            viewDurationSec: isSelf ? 0 : policySnapshot.viewDurationSec,
            protectScreenshot: isSelf ? false : policySnapshot.protectScreenshot,
            transferring: isSelf ? false : openNow,
            ts,
            status: isSelf ? 'delivered' : openNow ? 'sent' : 'sending',
          };

          setThreads((prev) => {
            const existing =
              prev[peerId] ??
              (isSelf
                ? createSelfThread()
                : {
                    peerId,
                    peerName: defaultPeerLabel(peerId),
                    peerUsername: peerIdToUsername(peerId) || undefined,
                    messages: [],
                    updatedAt: ts,
                    unread: 0,
                  });
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: [...existing.messages, newMsg],
                updatedAt: ts,
              },
            };
          });

          if (isSelf) continue;

          // Always await writing image to both local IndexedDB mailbox and decentralized GunDB relay;
          // live WebRTC / Gun ack clears pending delivery once recipient receives it.
          if (targetUsernameSnapshot && senderSnapshot) {
            const mailboxItem: MailboxItem = {
              id,
              toUsername: targetUsernameSnapshot,
              toPeerId: peerId,
              fromUsername: senderSnapshot.username,
              fromDisplayName: senderSnapshot.displayName,
              fromPeerId: senderPeerIdSnapshot,
              fromLang: senderLangSnapshot,
              kind: 'image',
              text: 'Photo',
              fileName: prep.fileName,
              mime: prep.mime,
              width: prep.width,
              height: prep.height,
              thumb: prep.thumbDataUrl,
              blob: prep.blob,
              bytes: prep.blob.size,
              source,
              allowDownload: policySnapshot.allowDownload,
              viewDurationSec: policySnapshot.viewDurationSec,
              protectScreenshot: policySnapshot.protectScreenshot,
              ts,
              delivered: false,
            };
            await enqueueMailboxItem(mailboxItem);
            postSyncBusEvent({
              type: 'mailbox-updated',
              toUsername: targetUsernameSnapshot,
              fromUsername: senderSnapshot.username,
              ts,
            });
            await pushMailboxItemToGun(mailboxItem);
            void sendRemoteWebPush({
              toUsername: targetUsernameSnapshot,
              fromUsername: senderSnapshot.username,
              title: senderSnapshot.displayName || `@${senderSnapshot.username}`,
              body: 'Sent you a photo',
              peerId: senderPeerIdSnapshot,
              kind: 'image',
            });
          }

          enqueueImageTransfer(peerId, {
            id,
            ts,
            fileName: prep.fileName,
            mime: prep.mime,
            width: prep.width,
            height: prep.height,
            thumb: prep.thumbDataUrl,
            blob: prep.blob,
            source,
            allowDownload: policySnapshot.allowDownload,
            viewDurationSec: policySnapshot.viewDurationSec,
            protectScreenshot: policySnapshot.protectScreenshot,
          });
        }
      };

      const scheduleCommits = () => {
        commitChain = commitChain.then(processOrderedCommits);
      };

      const runWorker = async () => {
        while (cursor < imageFiles.length) {
          const idx = cursor;
          cursor += 1;
          try {
            preparedSlots[idx] = await prepareImageForSend(imageFiles[idx]);
          } catch {
            failedSlots[idx] = true;
          }
          scheduleCommits();
        }
      };

      const workers = Math.min(2, imageFiles.length);
      await Promise.all(Array.from({ length: workers }, () => runWorker()));
      await commitChain;
    },
    [connectToPeer, enqueueImageTransfer, ownPeerId, setThreads]
  );

  const saveImageMessage = useCallback(async (peerId: string, messageId: string) => {
    const msg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
    if (!msg || msg.kind !== 'image') return false;
    if (msg.sender === 'peer' && msg.allowDownload === false) return false;

    let blob = getRuntimeMedia(messageId)?.blob;
    if (!blob && msg.imageUrl) {
      try {
        const res = await fetch(msg.imageUrl);
        blob = await res.blob();
      } catch {
        return false;
      }
    }
    if (!blob) return false;

    const ok = await saveImageToGallery(blob, msg.imageName || `blinkqr-${msg.ts}.jpg`);
    if (ok) {
      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: existing.messages.map((m) =>
              m.id === messageId ? { ...m, savedToDevice: true } : m
            ),
          },
        };
      });
    }
    return ok;
  }, [setThreads]);

  const markImageViewed = useCallback(
    (peerId: string, messageId: string) => {
      const targetMsg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
      if (!targetMsg || targetMsg.kind !== 'image' || targetMsg.sender !== 'peer') return;
      if (targetMsg.viewedAt) return;

      const viewedAt = Date.now();
      const dur =
        typeof targetMsg.viewDurationSec === 'number' && targetMsg.viewDurationSec > 0
          ? targetMsg.viewDurationSec
          : 0;
      const expiresAt = dur > 0 ? viewedAt + dur * 1000 : undefined;

      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        let changed = false;
        const nextMsgs = existing.messages.map((m) => {
          if (m.id !== messageId || m.kind !== 'image' || m.sender !== 'peer') return m;
          if (m.viewedAt) return m;
          changed = true;
          return {
            ...m,
            viewedAt,
            expiresAt,
          };
        });
        if (!changed) return prev;
        return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
      });

      // Notify sender across WebRTC P2P, BroadcastChannel, and GunDB so sender timer & deletion stay in sync
      const viewPacket: WirePacket = {
        type: 'img-viewed',
        id: messageId,
        viewedAt,
        expiresAt,
      };
      const conn = connsRef.current.get(peerId);
      if (conn && isConnHealthy(conn)) {
        try {
          conn.send(viewPacket);
        } catch {
          const list = pendingQueueRef.current.get(peerId) ?? [];
          list.push(viewPacket);
          pendingQueueRef.current.set(peerId, list);
        }
      } else {
        const list = pendingQueueRef.current.get(peerId) ?? [];
        list.push(viewPacket);
        pendingQueueRef.current.set(peerId, list);
      }

      const senderUsername =
        threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
      const viewerUsername = currentUserRef.current?.username;
      if (senderUsername && viewerUsername) {
        postSyncBusEvent({
          type: 'img-viewed',
          id: messageId,
          fromUsername: senderUsername,
          toUsername: viewerUsername,
          viewedAt,
          expiresAt,
        });
      }
      if (senderUsername) {
        void pushImageViewToGun(senderUsername, messageId, viewedAt, expiresAt);
      }
    },
    [setThreads]
  );

  // Automatically delete expired timed photos when their countdown finishes (on both sides)
  useEffect(() => {
    let earliestExpiry = Infinity;
    const now = Date.now();
    const expiredItems: Array<{ peerId: string; id: string; isPeerMsg: boolean }> = [];

    for (const [pid, thread] of Object.entries(threads)) {
      for (const m of thread.messages) {
        if (typeof m.expiresAt === 'number') {
          if (m.expiresAt <= now) {
            expiredItems.push({ peerId: pid, id: m.id, isPeerMsg: m.sender === 'peer' });
          } else if (m.expiresAt < earliestExpiry) {
            earliestExpiry = m.expiresAt;
          }
        }
      }
    }

    const purgeExpiredList = (items: Array<{ peerId: string; id: string; isPeerMsg: boolean }>) => {
      if (items.length === 0) return;
      for (const item of items) {
        revokeRuntimeMedia(item.id);
        if (canPersistRef.current) {
          void deletePersistedMediaById(item.id);
        }
        if (item.isPeerMsg) {
          const conn = connsRef.current.get(item.peerId);
          if (conn && isConnHealthy(conn)) {
            try {
              const delPacket: WirePacket = { type: 'delete', id: item.id };
              conn.send(delPacket);
            } catch {
              // Ignore P2P send error; GunDB imgviews handles offline deletion sync
            }
          }
        }
      }
      const expiredByPeer = new Map<string, Set<string>>();
      for (const item of items) {
        const set = expiredByPeer.get(item.peerId) ?? new Set<string>();
        set.add(item.id);
        expiredByPeer.set(item.peerId, set);
      }
      setThreads((prev) => {
        let changed = false;
        const next: Record<string, ChatThread> = {};
        for (const [pid, t] of Object.entries(prev)) {
          const dropSet = expiredByPeer.get(pid);
          if (!dropSet) {
            next[pid] = t;
            continue;
          }
          const filtered = t.messages.filter((m) => !dropSet.has(m.id));
          if (filtered.length !== t.messages.length) {
            changed = true;
            next[pid] = { ...t, messages: filtered };
          } else {
            next[pid] = t;
          }
        }
        return changed ? next : prev;
      });
    };

    if (expiredItems.length > 0) {
      purgeExpiredList(expiredItems);
      return;
    }

    if (!Number.isFinite(earliestExpiry)) return;
    const delayMs = Math.max(200, Math.min(earliestExpiry - now + 40, 60_000));
    const timer = window.setTimeout(() => {
      const tsNow = Date.now();
      const dueIds: Array<{ peerId: string; id: string; isPeerMsg: boolean }> = [];
      for (const [pid, t] of Object.entries(threadsRef.current)) {
        for (const m of t.messages) {
          if (typeof m.expiresAt === 'number' && m.expiresAt <= tsNow) {
            dueIds.push({ peerId: pid, id: m.id, isPeerMsg: m.sender === 'peer' });
          }
        }
      }
      purgeExpiredList(dueIds);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [threads, setThreads]);

  const setAutoSaveImages = useCallback((enabled: boolean) => {
    autoSaveRef.current = enabled;
    setAutoSaveImagesState(enabled);
    saveAutoSavePreference(enabled);
  }, []);

  const retryTranslateMessage = useCallback(
    (peerId: string, messageId: string) => {
      const lang = preferredLangRef.current;
      if (!lang) return;
      const msg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
      if (!msg) return;
      void runMessageTranslation(peerId, msg.id, msg.rawText || msg.text, lang);
    },
    [runMessageTranslation]
  );

  const sendTyping = useCallback((peerId: string, active: boolean) => {
    if (isSelfChat(peerId)) return;
    const conn = connsRef.current.get(peerId);
    if (conn && isConnHealthy(conn)) {
      const packet: WirePacket = { type: 'typing', active };
      conn.send(packet);
    }
  }, []);

  const deleteMessage = useCallback((peerId: string, messageId: string, forEveryone: boolean) => {
    revokeRuntimeMedia(messageId);
    if (canPersistRef.current) {
      void deletePersistedMediaById(messageId);
    }
    setThreads((prev) => {
      const existing = prev[peerId];
      if (!existing) return prev;
      return {
        ...prev,
        [peerId]: {
          ...existing,
          messages: existing.messages.filter((m) => m.id !== messageId),
        },
      };
    });

    if (forEveryone) {
      const conn = connsRef.current.get(peerId);
      if (conn && isConnHealthy(conn)) {
        const packet: WirePacket = { type: 'delete', id: messageId };
        conn.send(packet);
      }
    }
  }, [setThreads]);

  const clearMessages = useCallback((peerId: string, forBoth: boolean) => {
    const existingThread = threadsRef.current[peerId];
    if (existingThread) {
      for (const m of existingThread.messages) {
        if (m.kind === 'image') revokeRuntimeMedia(m.id);
      }
    }
    if (canPersistRef.current) {
      void deletePersistedMediaByPeer(peerId);
    }
    setThreads((prev) => {
      const existing = prev[peerId];
      if (!existing) return prev;
      return {
        ...prev,
        [peerId]: {
          ...existing,
          messages: [],
          unread: 0,
        },
      };
    });
    pendingQueueRef.current.delete(peerId);
    pendingImageQueueRef.current.delete(peerId);

    if (forBoth && !isSelfChat(peerId)) {
      const conn = connsRef.current.get(peerId);
      if (conn && isConnHealthy(conn)) {
        const packet: WirePacket = { type: 'clear' };
        conn.send(packet);
      }
    }
  }, [setThreads]);

  const deleteThread = useCallback((peerId: string) => {
    if (isSelfChat(peerId)) {
      // Self Chat stays permanently in the list; deleting only clears its messages if triggered.
      clearMessages(peerId, false);
      return;
    }
    const existingThread = threadsRef.current[peerId];
    if (existingThread) {
      for (const m of existingThread.messages) {
        if (m.kind === 'image') revokeRuntimeMedia(m.id);
      }
    }
    if (canPersistRef.current) {
      void deletePersistedMediaByPeer(peerId);
    }
    const conn = connsRef.current.get(peerId);
    if (conn) {
      conn.close();
      connsRef.current.delete(peerId);
    }
    pendingQueueRef.current.delete(peerId);
    pendingImageQueueRef.current.delete(peerId);
    pendingDialsRef.current.delete(peerId);
    setConnectionStates((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setTypingPeers((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setErrorHints((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setThreads((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
  }, [clearMessages, setThreads]);

  const clearAllThreads = useCallback(() => {
    connsRef.current.forEach((c) => c.close());
    connsRef.current.clear();
    pendingQueueRef.current.clear();
    pendingImageQueueRef.current.clear();
    pendingDialsRef.current.clear();
    for (const [pid, thread] of Object.entries(threadsRef.current)) {
      if (isSelfChat(pid)) continue;
      for (const m of thread.messages) {
        if (m.kind === 'image') revokeRuntimeMedia(m.id);
      }
      if (canPersistRef.current) {
        void deletePersistedMediaByPeer(pid);
      }
    }
    setConnectionStates({});
    setTypingPeers({});
    setErrorHints({});
    setThreads((prev) => ({
      [SELF_CHAT_PEER_ID]: createSelfThread(prev[SELF_CHAT_PEER_ID]),
    }));
  }, [setThreads]);

  const setDisplayName = useCallback(
    (nextName: string) => {
      const trimmed = nextName.slice(0, 28);
      setDisplayNameState(trimmed);
      saveDisplayName(trimmed, isGuestSession && !canPersistRef.current);
      const packet: WirePacket = {
        type: 'hello',
        name: trimmed.trim(),
        username: currentUserRef.current?.username,
        lang: preferredLangRef.current || undefined,
      };
      connsRef.current.forEach((conn) => {
        if (isConnHealthy(conn)) conn.send(packet);
      });
    },
    [isGuestSession]
  );

  const regeneratePeerId = useCallback(() => {
    if (currentUserRef.current) return;
    const fresh = generatePeerId(false);
    saveOwnPeerId(fresh);
    setConnectionStates({});
    setErrorHints({});
    setTypingPeers({});
    setGuestPeerId(fresh);
  }, []);

  const broadcastProfileUpdate = useCallback(
    async (prevUser: UserProfile, nextUser: UserProfile) => {
      const usernameChanged = prevUser.username !== nextUser.username;
      const nameChanged = prevUser.displayName.trim() !== nextUser.displayName.trim();
      if (!usernameChanged && !nameChanged) return;

      const ts = Date.now();
      const eventId = generateMessageId();
      const payload: ProfileUpdatePayload = {
        eventId,
        oldUsername: prevUser.username,
        newUsername: nextUser.username,
        oldPeerId: prevUser.peerId,
        newPeerId: nextUser.peerId,
        oldDisplayName: prevUser.displayName,
        newDisplayName: nextUser.displayName,
        ts,
      };
      const selfSysText = formatSelfProfileChangeText(payload);

      if (usernameChanged) {
        isRenamingOwnAccountRef.current = true;
        if (activePeerRef.current && activePeerRef.current !== nextUser.peerId) {
          pendingDialsRef.current.add(activePeerRef.current);
        }
        connsRef.current.forEach((conn, pid) => {
          if (isConnHealthy(conn) && pid !== nextUser.peerId) {
            pendingDialsRef.current.add(pid);
          }
        });
      }

      // Compute & synchronously persist self system message across all existing chats
      // before updateProfile copies oldUsername threads -> newUsername threads.
      const snapshotThreads = threadsRef.current;
      const nextThreadsMap: Record<string, ChatThread> = {};
      let anyThreadUpdated = false;
      for (const [pid, thread] of Object.entries(snapshotThreads)) {
        const alreadyHas = thread.messages.some(
          (m) => m.systemEventId === eventId || m.id === eventId
        );
        if (!alreadyHas) {
          anyThreadUpdated = true;
          const selfMsg: ChatMessage = {
            id: `${eventId}-self`,
            sender: 'me',
            kind: 'system',
            rawText: selfSysText,
            text: selfSysText,
            systemEventId: eventId,
            ts,
          };
          nextThreadsMap[pid] = {
            ...thread,
            messages: [...thread.messages, selfMsg],
            updatedAt: Math.max(thread.updatedAt, ts),
          };
        } else {
          nextThreadsMap[pid] = thread;
        }
      }

      if (anyThreadUpdated) {
        threadsRef.current = nextThreadsMap;
        setThreads(nextThreadsMap);
        if (canPersistRef.current) {
          persistSavedThreads(nextThreadsMap, prevUser.username);
        }
      }

      const updatePacket: WirePacket = {
        type: 'profile-update',
        ...payload,
      };
      const helloPacket: WirePacket = {
        type: 'hello',
        name: nextUser.displayName.trim(),
        username: nextUser.username,
        lang: preferredLangRef.current || undefined,
      };

      let openConnCount = 0;
      connsRef.current.forEach((conn) => {
        if (isConnHealthy(conn)) {
          openConnCount += 1;
          try {
            conn.send(updatePacket);
            conn.send(helloPacket);
          } catch {
            // Relay fallback handles offline/closed links below
          }
        }
      });

      const peerSysText = formatPeerProfileChangeText(payload);
      const mailboxTasks: Promise<unknown>[] = [];
      for (const [pid, thread] of Object.entries(snapshotThreads)) {
        const targetUsername = thread.peerUsername || peerIdToUsername(pid);
        if (!targetUsername || targetUsername === nextUser.username) continue;
        const mailboxItem: MailboxItem = {
          id: `${eventId}:${targetUsername}`,
          toUsername: targetUsername,
          toPeerId: pid,
          fromUsername: nextUser.username,
          fromDisplayName: nextUser.displayName,
          fromPeerId: nextUser.peerId,
          fromLang: preferredLangRef.current || undefined,
          kind: 'profile-update',
          text: peerSysText,
          profileUpdate: payload,
          ts,
          delivered: false,
        };
        mailboxTasks.push(
          enqueueMailboxItem(mailboxItem).then(() => {
            postSyncBusEvent({
              type: 'mailbox-updated',
              toUsername: targetUsername,
              fromUsername: nextUser.username,
              ts,
            });
          })
        );
        mailboxTasks.push(pushMailboxItemToGun(mailboxItem));
      }

      if (mailboxTasks.length > 0) {
        await Promise.allSettled(mailboxTasks);
      }

      if (usernameChanged && openConnCount > 0) {
        await new Promise<void>((r) => window.setTimeout(r, 150));
      }
    },
    [setThreads]
  );

  const retryNode = useCallback(() => {
    unavailableRetryRef.current = 0;
    const peer = peerRef.current;
    if (peer && !peer.destroyed && peer.disconnected) {
      setNodeStatus('initializing');
      try {
        peer.reconnect();
        return;
      } catch {
        // Fall through to full recreate
      }
    }
    setNodeStatus('initializing');
    setPeerEpoch((n) => n + 1);
  }, []);

  return {
    ownPeerId,
    displayName,
    setDisplayName,
    preferredLanguage,
    setPreferredLanguage,
    retryTranslateMessage,
    nodeStatus,
    threads,
    connectionStates,
    typingPeers,
    errorHints,
    connectToPeer,
    sendMessage,
    sendChecklist,
    toggleChecklistItem,
    sendImages,
    saveImageMessage,
    markImageViewed,
    autoSaveImages,
    setAutoSaveImages,
    sendTyping,
    deleteMessage,
    clearMessages,
    deleteThread,
    clearAllThreads,
    regeneratePeerId,
    broadcastProfileUpdate,
    retryNode,
  };
}
