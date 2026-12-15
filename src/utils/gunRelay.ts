import Gun from 'gun/gun';
import type { IGunInstance } from 'gun';
import type { ChecklistItem, GossipUserRecord, MailboxItem, UserProfile } from '../types';
import {
  base64ToBlob,
  blobToBase64,
  prepareRelayImageCopy,
  sliceIntoChunks,
} from './imageMedia';

const GUN_PEERS = [
  'https://try.axe.eco/gun',
  'https://test.era.eco/gun',
];

const GUN_NAMESPACE = 'blinkqr_mesh_v3';
const GUN_CHUNK_CHARS = 20_000;
const DELIVERED_GUN_IDS_PREFIX = 'blinkqr_gun_delivered_v1_';

type GunNode = ReturnType<IGunInstance['get']>;

let gunInstance: IGunInstance | null = null;
let gunRootInstance: GunNode | null = null;
const pendingGunWrites = new Set<Promise<unknown>>();

function trackGunWrite<T>(promise: Promise<T>): Promise<T> {
  pendingGunWrites.add(promise);
  void promise.finally(() => {
    pendingGunWrites.delete(promise);
  });
  return promise;
}

export async function flushPendingGunWrites(timeoutMs = 4000): Promise<void> {
  if (pendingGunWrites.size === 0) return;
  const all = Promise.allSettled(Array.from(pendingGunWrites));
  await Promise.race([
    all,
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

interface InternalGunPeer {
  url?: string;
  wire?: WebSocket;
  retry?: number;
  defer?: number;
}

interface InternalGunRoot {
  _?: {
    opt?: {
      peers?: Record<string, InternalGunPeer>;
      wire?: (peer: InternalGunPeer) => void;
    };
  };
}

export function getGunInstance(): IGunInstance {
  if (!gunInstance) {
    gunInstance = Gun({
      peers: GUN_PEERS,
      localStorage: false,
    });
  }
  return gunInstance;
}

export function getGunRoot(): GunNode {
  if (!gunRootInstance) {
    gunRootInstance = getGunInstance().get(GUN_NAMESPACE);
  }
  return gunRootInstance;
}

function hasOpenRelaySocket(): boolean {
  const root = getGunInstance() as unknown as InternalGunRoot;
  const peers = root._?.opt?.peers;
  if (!peers) return false;
  return Object.values(peers).some((p) => p?.wire?.readyState === WebSocket.OPEN);
}

/**
 * Resets Gun's internal WebSocket retry counters and immediately re-opens any
 * disconnected relay sockets so offline -> online delivery happens without backoff delay.
 */
export function forceGunReconnect(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const root = getGunInstance() as unknown as InternalGunRoot;
  const peers = root._?.opt?.peers;
  const openWire = root._?.opt?.wire;
  if (!peers || !openWire) return;
  for (const peer of Object.values(peers)) {
    if (!peer) continue;
    peer.retry = 60;
    if (peer.defer !== undefined) {
      window.clearTimeout(peer.defer);
      peer.defer = undefined;
    }
    const ready = peer.wire?.readyState;
    if (ready !== WebSocket.OPEN && ready !== WebSocket.CONNECTING) {
      try {
        openWire(peer);
      } catch {
        // Ignore transient socket errors
      }
    }
  }
}

async function ensureRelayConnected(maxWaitMs = 900): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (hasOpenRelaySocket()) return;
  forceGunReconnect();
  const start = Date.now();
  while (!hasOpenRelaySocket() && Date.now() - start < maxWaitMs) {
    await new Promise<void>((r) => window.setTimeout(r, 90));
  }
}

function gunPutWithTimeout(
  node: GunNode,
  payload: Record<string, string | number | boolean | null>,
  timeoutMs = 900
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    try {
      (node as unknown as {
        put: (
          data: Record<string, string | number | boolean | null>,
          cb?: (ack: { err?: unknown }) => void
        ) => void;
      }).put(payload, (ack) => {
        if (!ack?.err) {
          finish();
        }
      });
    } catch {
      finish();
    }
  });
}

export async function checkRemoteUsernameExists(username: string): Promise<boolean> {
  const clean = username.trim().toLowerCase();
  if (!clean || clean.length < 3) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

  await ensureRelayConnected(1000);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (val: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(false), 1500);
    try {
      getGunRoot()
        .get('users')
        .get(clean)
        .once((raw: unknown) => {
          const data = raw as Record<string, unknown> | null | undefined;
          if (
            data &&
            data.active !== false &&
            typeof data.username === 'string' &&
            data.username.toLowerCase() === clean
          ) {
            finish(true);
            return;
          }
          // Wait briefly in case local cache returned empty before relay responded
          if (!data) return;
          finish(false);
        });
    } catch {
      finish(false);
    }
  });
}

export function publishUserToGun(user: UserProfile): void {
  const clean = user.username.trim().toLowerCase();
  if (!clean || clean.length < 3) return;
  forceGunReconnect();
  const payload = {
    username: clean,
    displayName: (user.displayName || clean).trim().slice(0, 28) || clean,
    peerId: user.peerId,
    online: Boolean(user.online),
    lastSeen: user.lastSeen || Date.now(),
    createdAt: user.createdAt || Date.now(),
    lang: user.lang || '',
    active: true,
  };
  void gunPutWithTimeout(getGunRoot().get('users').get(clean), payload, 800);
}

export async function removeUserFromGun(username: string): Promise<void> {
  const clean = username.trim().toLowerCase();
  if (!clean) return;
  await ensureRelayConnected(800);
  await gunPutWithTimeout(
    getGunRoot().get('users').get(clean),
    {
      active: false,
      online: false,
      username: '',
      displayName: '',
      peerId: '',
      lastSeen: Date.now(),
    },
    1000
  );
}

export interface GunUserRedirect {
  oldUsername: string;
  newUsername: string;
  newPeerId: string;
  newDisplayName: string;
  ts: number;
}

export function publishUserRedirectToGun(
  oldUsername: string,
  newUsername: string,
  newPeerId: string,
  newDisplayName: string
): Promise<boolean> {
  const cleanOld = oldUsername.trim().toLowerCase();
  const cleanNew = newUsername.trim().toLowerCase();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return Promise.resolve(false);
  return trackGunWrite(
    (async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      await ensureRelayConnected(1000);
      await gunPutWithTimeout(
        getGunRoot().get('redirects').get(cleanOld),
        {
          oldUsername: cleanOld,
          newUsername: cleanNew,
          newPeerId,
          newDisplayName: (newDisplayName || cleanNew).slice(0, 28),
          ts: Date.now(),
        },
        1000
      );
      return true;
    })()
  );
}

export async function fetchUserRedirectFromGun(
  oldUsername: string
): Promise<GunUserRedirect | null> {
  const cleanOld = oldUsername.trim().toLowerCase();
  if (!cleanOld) return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  await ensureRelayConnected(1200);
  return new Promise<GunUserRedirect | null>((resolve) => {
    let settled = false;
    let sub: { off?: () => void } | undefined;
    const finish = (val: GunUserRedirect | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        sub?.off?.();
      } catch {
        // Ignore off error
      }
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 1600);
    const handleRaw = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const rec = raw as Record<string, unknown>;
      const newUsername =
        typeof rec.newUsername === 'string' ? rec.newUsername.trim().toLowerCase() : '';
      const newPeerId = typeof rec.newPeerId === 'string' ? rec.newPeerId.trim() : '';
      if (newUsername && newPeerId) {
        finish({
          oldUsername: cleanOld,
          newUsername,
          newPeerId,
          newDisplayName:
            typeof rec.newDisplayName === 'string' && rec.newDisplayName
              ? rec.newDisplayName
              : `@${newUsername}`,
          ts: typeof rec.ts === 'number' ? rec.ts : Date.now(),
        });
      }
    };
    try {
      const node = getGunRoot().get('redirects').get(cleanOld);
      sub = node.on(handleRaw) as unknown as { off?: () => void } | undefined;
      node.once(handleRaw);
    } catch {
      finish(null);
    }
  });
}

export function subscribeGlobalDirectory(
  onUsers: (records: GossipUserRecord[]) => void,
  onRemoved: (username: string) => void
): () => void {
  let disposed = false;
  forceGunReconnect();

  const handleRecord = (raw: unknown, key: string) => {
    if (disposed) return;
    const cleanKey = (key || '').trim().toLowerCase();
    if (!raw || typeof raw !== 'object') {
      if (cleanKey.length >= 3) onRemoved(cleanKey);
      return;
    }
    const rec = raw as Record<string, unknown>;
    if (rec.active === false || !rec.username) {
      if (cleanKey.length >= 3) onRemoved(cleanKey);
      return;
    }
    const uname = String(rec.username).trim().toLowerCase();
    if (uname.length < 3) return;
    onUsers([
      {
        username: uname,
        displayName: String(rec.displayName || uname).slice(0, 28),
        peerId: String(rec.peerId || `bqr-u-${uname}`),
        online: Boolean(rec.online),
        lastSeen: typeof rec.lastSeen === 'number' ? rec.lastSeen : Date.now(),
        lang: typeof rec.lang === 'string' && rec.lang ? rec.lang : undefined,
      },
    ]);
  };

  const usersNode = getGunRoot().get('users');
  const sub = usersNode.map().on((data: unknown, key: string) => {
    handleRecord(data, key);
  });

  const refresh = () => {
    if (disposed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    forceGunReconnect();
    usersNode.map().once((data: unknown, key: string) => {
      handleRecord(data, key);
    });
  };

  const onOnline = () => {
    window.setTimeout(refresh, 300);
  };
  const initTimer = window.setTimeout(refresh, 500);
  window.addEventListener('online', onOnline);
  const pollTimer = window.setInterval(refresh, 15_000);

  return () => {
    disposed = true;
    window.clearTimeout(initTimer);
    window.removeEventListener('online', onOnline);
    window.clearInterval(pollTimer);
    try {
      (sub as unknown as { off?: () => void })?.off?.();
    } catch {
      // Ignore off errors
    }
  };
}

export function pushMailboxItemToGun(item: MailboxItem): Promise<boolean> {
  return trackGunWrite(pushMailboxItemToGunInternal(item));
}

async function pushMailboxItemToGunInternal(item: MailboxItem): Promise<boolean> {
  const toUser = item.toUsername.trim().toLowerCase();
  const fromUser = item.fromUsername.trim().toLowerCase();
  if (!toUser || !fromUser || !item.id) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

  await ensureRelayConnected(2000);
  const root = getGunRoot();

  if (item.kind === 'image') {
    let rawBlob: Blob | undefined;
    if (item.imageData) {
      rawBlob = new Blob([item.imageData], { type: item.mime || 'image/jpeg' });
    } else if (item.blob instanceof Blob) {
      rawBlob = item.blob;
    }
    if (!rawBlob) return false;

    const prepared = await prepareRelayImageCopy(rawBlob, item.mime || 'image/jpeg');
    const base64 = await blobToBase64(prepared.blob);
    const chunks = sliceIntoChunks(base64, GUN_CHUNK_CHARS);
    const chunkParent = root.get('imgchunks').get(item.id);

    // Write image chunks first in small batches so all chunks are present when inbox node appears
    const BATCH = 4;
    for (let i = 0; i < chunks.length; i += BATCH) {
      const slice = chunks.slice(i, i + BATCH);
      await Promise.all(
        slice.map((chunkData, offset) => {
          const idx = i + offset;
          return gunPutWithTimeout(
            chunkParent.get(`c_${idx}`),
            { i: idx, d: chunkData },
            1100
          );
        })
      );
    }

    const safeThumb =
      item.thumb && item.thumb.length <= 6000 ? item.thumb : '';

    await gunPutWithTimeout(
      root.get('inbox').get(toUser).get(item.id),
      {
        id: item.id,
        kind: 'image',
        toUsername: toUser,
        toPeerId: item.toPeerId,
        fromUsername: fromUser,
        fromDisplayName: (item.fromDisplayName || fromUser).slice(0, 28),
        fromPeerId: item.fromPeerId,
        fromLang: item.fromLang || '',
        text: 'Photo',
        fileName: item.fileName || `blinkqr-${item.ts}.jpg`,
        mime: prepared.mime,
        width: item.width || 0,
        height: item.height || 0,
        bytes: prepared.blob.size,
        thumb: safeThumb,
        totalChunks: chunks.length,
        source: item.source === 'camera' ? 'camera' : 'gallery',
        allowDownload: item.allowDownload !== false,
        viewDurationSec: typeof item.viewDurationSec === 'number' ? item.viewDurationSec : 60,
        protectScreenshot: item.protectScreenshot !== false,
        ts: item.ts,
        cleared: false,
      },
      1200
    );
    return true;
  }

  if (item.kind === 'profile-update' && item.profileUpdate) {
    const pu = item.profileUpdate;
    await gunPutWithTimeout(
      root.get('inbox').get(toUser).get(item.id),
      {
        id: item.id,
        kind: 'profile-update',
        toUsername: toUser,
        toPeerId: item.toPeerId,
        fromUsername: fromUser,
        fromDisplayName: (item.fromDisplayName || fromUser).slice(0, 28),
        fromPeerId: item.fromPeerId,
        fromLang: item.fromLang || '',
        text: item.text,
        puEventId: pu.eventId,
        puOldUsername: pu.oldUsername,
        puNewUsername: pu.newUsername,
        puOldPeerId: pu.oldPeerId,
        puNewPeerId: pu.newPeerId,
        puOldDisplayName: pu.oldDisplayName,
        puNewDisplayName: pu.newDisplayName,
        puTs: pu.ts,
        ts: item.ts,
        cleared: false,
      },
      1100
    );
    return true;
  }

  if (item.kind === 'list') {
    const listItemsJson = JSON.stringify(item.listItems ?? []);
    await gunPutWithTimeout(
      root.get('inbox').get(toUser).get(item.id),
      {
        id: item.id,
        kind: 'list',
        toUsername: toUser,
        toPeerId: item.toPeerId,
        fromUsername: fromUser,
        fromDisplayName: (item.fromDisplayName || fromUser).slice(0, 28),
        fromPeerId: item.fromPeerId,
        fromLang: item.fromLang || '',
        text: item.text,
        listTitle: item.listTitle || '',
        listItemsJson,
        ts: item.ts,
        cleared: false,
      },
      1100
    );
    return true;
  }

  if (item.kind === 'list-toggle') {
    await gunPutWithTimeout(
      root.get('inbox').get(toUser).get(item.id),
      {
        id: item.id,
        kind: 'list-toggle',
        toUsername: toUser,
        toPeerId: item.toPeerId,
        fromUsername: fromUser,
        fromDisplayName: (item.fromDisplayName || fromUser).slice(0, 28),
        fromPeerId: item.fromPeerId,
        fromLang: item.fromLang || '',
        text: item.text || '',
        listTargetMsgId: item.listTargetMsgId || '',
        listItemId: item.listItemId || '',
        listChecked: Boolean(item.listChecked),
        ts: item.ts,
        cleared: false,
      },
      1100
    );
    return true;
  }

  await gunPutWithTimeout(
    root.get('inbox').get(toUser).get(item.id),
    {
      id: item.id,
      kind: 'text',
      toUsername: toUser,
      toPeerId: item.toPeerId,
      fromUsername: fromUser,
      fromDisplayName: (item.fromDisplayName || fromUser).slice(0, 28),
      fromPeerId: item.fromPeerId,
      fromLang: item.fromLang || '',
      text: item.text,
      ts: item.ts,
      cleared: false,
    },
    1100
  );
  return true;
}

function loadDeliveredGunIds(username: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${DELIVERED_GUN_IDS_PREFIX}${username}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function saveDeliveredGunIds(username: string, ids: Set<string>): void {
  try {
    const arr = Array.from(ids).slice(-500);
    window.localStorage.setItem(`${DELIVERED_GUN_IDS_PREFIX}${username}`, JSON.stringify(arr));
  } catch {
    // Ignore quota errors
  }
}

export function clearDeliveredGunIds(username: string): void {
  try {
    window.localStorage.removeItem(`${DELIVERED_GUN_IDS_PREFIX}${username.trim().toLowerCase()}`);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Marks ONLY the deleted user's own incoming Gun inbox as cleared.
 * Never touches outbox/inbox nodes addressed to OTHER recipients.
 */
export async function clearInboxInGun(username: string): Promise<void> {
  const clean = username.trim().toLowerCase();
  if (!clean) return;
  clearDeliveredGunIds(clean);
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  await ensureRelayConnected(1000);
  const inboxNode = getGunRoot().get('inbox').get(clean);
  const keys: string[] = [];
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 1100);
    try {
      inboxNode.map().once((raw: unknown, key: string) => {
        if (raw && typeof raw === 'object' && (raw as { cleared?: boolean }).cleared !== true) {
          keys.push(key);
        }
      });
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
  await Promise.all(
    keys.map((k) =>
      gunPutWithTimeout(inboxNode.get(k), { cleared: true, text: '', thumb: '' }, 600)
    )
  );
}

function ackGunInboxItem(toUsername: string, id: string, fromUsername: string): void {
  const root = getGunRoot();
  void gunPutWithTimeout(
    root.get('inbox').get(toUsername).get(id),
    { cleared: true },
    600
  );
  if (fromUsername) {
    void gunPutWithTimeout(
      root.get('acks').get(fromUsername).get(id),
      { id, toUsername, ts: Date.now() },
      600
    );
  }
}

async function fetchGunImageChunks(msgId: string, totalChunks: number): Promise<string | null> {
  if (!hasOpenRelaySocket()) {
    await ensureRelayConnected(1500);
  }
  const count = Math.max(1, Math.min(totalChunks, 500));
  const chunkParent = getGunRoot().get('imgchunks').get(msgId);
  const parts = new Array<string | undefined>(count);
  let received = 0;

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const subs: Array<{ off?: () => void } | undefined> = [];
    let pollTimer = 0;
    let hardTimer = 0;

    const requestMissing = () => {
      if (settled) return;
      for (let i = 0; i < count; i++) {
        if (parts[i] === undefined) {
          chunkParent.get(`c_${i}`).once((raw: unknown) => {
            recordChunk(i, raw);
          });
        }
      }
    };

    const onOnline = () => {
      forceGunReconnect();
      window.setTimeout(requestMissing, 350);
    };

    const cleanup = () => {
      window.clearInterval(pollTimer);
      window.clearTimeout(hardTimer);
      window.removeEventListener('online', onOnline);
      for (const s of subs) {
        try {
          s?.off?.();
        } catch {
          // Ignore
        }
      }
    };

    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const recordChunk = (idx: number, raw: unknown) => {
      if (settled || idx < 0 || idx >= count) return;
      if (!raw || typeof raw !== 'object') return;
      const d = (raw as { d?: unknown }).d;
      if (typeof d === 'string' && parts[idx] === undefined) {
        parts[idx] = d;
        received += 1;
        if (received >= count) {
          finish(parts.join(''));
        }
      }
    };

    for (let i = 0; i < count; i++) {
      const sub = chunkParent.get(`c_${i}`).on((raw: unknown) => {
        recordChunk(i, raw);
      }) as unknown as { off?: () => void } | undefined;
      subs.push(sub);
    }

    window.addEventListener('online', onOnline);
    pollTimer = window.setInterval(requestMissing, 1100);

    hardTimer = window.setTimeout(() => {
      finish(received >= count ? parts.join('') : null);
    }, 28_000);
  });
}

export function subscribeInboxFromGun(
  username: string,
  onItem: (item: MailboxItem) => Promise<void>
): () => void {
  const clean = username.trim().toLowerCase();
  if (!clean) return () => {};

  let disposed = false;
  const deliveredIds = loadDeliveredGunIds(clean);
  const inFlightIds = new Set<string>();
  const root = getGunRoot();
  const inboxNode = root.get('inbox').get(clean);

  forceGunReconnect();

  const processRawNode = async (raw: unknown) => {
    if (disposed || !raw || typeof raw !== 'object') return;
    const rec = raw as Record<string, unknown>;
    if (rec.cleared === true) return;
    const id = typeof rec.id === 'string' ? rec.id : '';
    const toUsername = typeof rec.toUsername === 'string' ? rec.toUsername.toLowerCase() : '';
    const fromUsername = typeof rec.fromUsername === 'string' ? rec.fromUsername.toLowerCase() : '';
    if (!id || toUsername !== clean || !fromUsername) return;
    if (deliveredIds.has(id) || inFlightIds.has(id)) return;

    inFlightIds.add(id);
    try {
      const kind =
        rec.kind === 'image'
          ? 'image'
          : rec.kind === 'profile-update'
            ? 'profile-update'
            : rec.kind === 'list'
              ? 'list'
              : rec.kind === 'list-toggle'
                ? 'list-toggle'
                : 'text';
      const ts = typeof rec.ts === 'number' ? rec.ts : Date.now();
      const fromDisplayName =
        typeof rec.fromDisplayName === 'string' && rec.fromDisplayName
          ? rec.fromDisplayName
          : `@${fromUsername}`;
      const fromPeerId =
        typeof rec.fromPeerId === 'string' && rec.fromPeerId
          ? rec.fromPeerId
          : `bqr-u-${fromUsername}`;
      const fromLang =
        typeof rec.fromLang === 'string' && rec.fromLang ? rec.fromLang : undefined;

      if (kind === 'image') {
        const totalChunks =
          typeof rec.totalChunks === 'number' && rec.totalChunks > 0 ? rec.totalChunks : 1;
        const base64 = await fetchGunImageChunks(id, totalChunks);
        if (disposed) return;
        if (!base64) {
          // Release lock so next online refresh retries incomplete chunks
          inFlightIds.delete(id);
          return;
        }
        const mime =
          typeof rec.mime === 'string' && rec.mime ? rec.mime : 'image/jpeg';
        const blob = base64ToBlob(base64, mime);
        const imageData = await blob.arrayBuffer();

        const item: MailboxItem = {
          id,
          toUsername: clean,
          toPeerId:
            typeof rec.toPeerId === 'string' && rec.toPeerId
              ? rec.toPeerId
              : `bqr-u-${clean}`,
          fromUsername,
          fromDisplayName,
          fromPeerId,
          fromLang,
          kind: 'image',
          text: 'Photo',
          fileName:
            typeof rec.fileName === 'string' && rec.fileName
              ? rec.fileName
              : `blinkqr-${ts}.jpg`,
          mime,
          width: typeof rec.width === 'number' ? rec.width : undefined,
          height: typeof rec.height === 'number' ? rec.height : undefined,
          thumb: typeof rec.thumb === 'string' && rec.thumb ? rec.thumb : undefined,
          imageData,
          bytes: imageData.byteLength,
          source: rec.source === 'camera' ? 'camera' : 'gallery',
          allowDownload: typeof rec.allowDownload === 'boolean' ? rec.allowDownload : true,
          viewDurationSec: typeof rec.viewDurationSec === 'number' ? rec.viewDurationSec : 0,
          protectScreenshot:
            typeof rec.protectScreenshot === 'boolean' ? rec.protectScreenshot : true,
          ts,
          delivered: false,
        };
        await onItem(item);
      } else if (kind === 'profile-update') {
        const eventId = typeof rec.puEventId === 'string' ? rec.puEventId : id;
        const oldUsername =
          typeof rec.puOldUsername === 'string' ? rec.puOldUsername : fromUsername;
        const newUsername =
          typeof rec.puNewUsername === 'string' ? rec.puNewUsername : fromUsername;
        const oldPeerId =
          typeof rec.puOldPeerId === 'string' ? rec.puOldPeerId : fromPeerId;
        const newPeerId =
          typeof rec.puNewPeerId === 'string' ? rec.puNewPeerId : fromPeerId;
        const oldDisplayName =
          typeof rec.puOldDisplayName === 'string' ? rec.puOldDisplayName : fromDisplayName;
        const newDisplayName =
          typeof rec.puNewDisplayName === 'string' ? rec.puNewDisplayName : fromDisplayName;
        const puTs = typeof rec.puTs === 'number' ? rec.puTs : ts;

        const item: MailboxItem = {
          id,
          toUsername: clean,
          toPeerId:
            typeof rec.toPeerId === 'string' && rec.toPeerId
              ? rec.toPeerId
              : `bqr-u-${clean}`,
          fromUsername,
          fromDisplayName,
          fromPeerId,
          fromLang,
          kind: 'profile-update',
          text: typeof rec.text === 'string' ? rec.text : '',
          profileUpdate: {
            eventId,
            oldUsername,
            newUsername,
            oldPeerId,
            newPeerId,
            oldDisplayName,
            newDisplayName,
            ts: puTs,
          },
          ts,
          delivered: false,
        };
        await onItem(item);
      } else if (kind === 'list') {
        let parsedItems: ChecklistItem[] = [];
        if (typeof rec.listItemsJson === 'string' && rec.listItemsJson) {
          try {
            const rawArr = JSON.parse(rec.listItemsJson) as unknown;
            if (Array.isArray(rawArr)) {
              parsedItems = rawArr
                .filter(
                  (entry): entry is Record<string, unknown> =>
                    Boolean(entry && typeof entry === 'object')
                )
                .map((entry, idx) => ({
                  id:
                    typeof entry.id === 'string' && entry.id
                      ? entry.id
                      : `${id}-item-${idx}`,
                  text: typeof entry.text === 'string' ? entry.text.trim() : '',
                  checked: Boolean(entry.checked),
                  updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : ts,
                }))
                .filter((entry) => entry.text.length > 0);
            }
          } catch {
            parsedItems = [];
          }
        }
        if (parsedItems.length === 0) {
          inFlightIds.delete(id);
          return;
        }
        const listTitle =
          typeof rec.listTitle === 'string' && rec.listTitle.trim()
            ? rec.listTitle.trim()
            : undefined;
        const item: MailboxItem = {
          id,
          toUsername: clean,
          toPeerId:
            typeof rec.toPeerId === 'string' && rec.toPeerId
              ? rec.toPeerId
              : `bqr-u-${clean}`,
          fromUsername,
          fromDisplayName,
          fromPeerId,
          fromLang,
          kind: 'list',
          text: typeof rec.text === 'string' && rec.text ? rec.text : listTitle || 'Checklist',
          listTitle,
          listItems: parsedItems,
          ts,
          delivered: false,
        };
        await onItem(item);
      } else if (kind === 'list-toggle') {
        const listTargetMsgId =
          typeof rec.listTargetMsgId === 'string' ? rec.listTargetMsgId : '';
        const listItemId = typeof rec.listItemId === 'string' ? rec.listItemId : '';
        if (!listTargetMsgId || !listItemId) {
          inFlightIds.delete(id);
          return;
        }
        const item: MailboxItem = {
          id,
          toUsername: clean,
          toPeerId:
            typeof rec.toPeerId === 'string' && rec.toPeerId
              ? rec.toPeerId
              : `bqr-u-${clean}`,
          fromUsername,
          fromDisplayName,
          fromPeerId,
          fromLang,
          kind: 'list-toggle',
          text: '',
          listTargetMsgId,
          listItemId,
          listChecked: Boolean(rec.listChecked),
          ts,
          delivered: false,
        };
        await onItem(item);
      } else {
        const text = typeof rec.text === 'string' ? rec.text : '';
        if (!text) {
          inFlightIds.delete(id);
          return;
        }
        const item: MailboxItem = {
          id,
          toUsername: clean,
          toPeerId:
            typeof rec.toPeerId === 'string' && rec.toPeerId
              ? rec.toPeerId
              : `bqr-u-${clean}`,
          fromUsername,
          fromDisplayName,
          fromPeerId,
          fromLang,
          kind: 'text',
          text,
          ts,
          delivered: false,
        };
        await onItem(item);
      }

      deliveredIds.add(id);
      saveDeliveredGunIds(clean, deliveredIds);
      ackGunInboxItem(clean, id, fromUsername);
    } catch {
      inFlightIds.delete(id);
    }
  };

  const sub = inboxNode.map().on((raw: unknown) => {
    void processRawNode(raw);
  });

  const refreshInbox = () => {
    if (disposed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    forceGunReconnect();
    const pull = () => {
      if (disposed) return;
      inboxNode.map().once((raw: unknown) => {
        void processRawNode(raw);
      });
    };
    if (hasOpenRelaySocket()) {
      pull();
    } else {
      window.setTimeout(pull, 380);
    }
  };

  const onOnline = () => {
    refreshInbox();
    window.setTimeout(refreshInbox, 1100);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') refreshInbox();
  };

  const initTimer1 = window.setTimeout(refreshInbox, 450);
  const initTimer2 = window.setTimeout(refreshInbox, 1500);

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);
  const pollTimer = window.setInterval(refreshInbox, 3500);

  return () => {
    disposed = true;
    window.clearTimeout(initTimer1);
    window.clearTimeout(initTimer2);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibility);
    window.clearInterval(pollTimer);
    try {
      (sub as unknown as { off?: () => void })?.off?.();
    } catch {
      // Ignore off error
    }
  };
}

export function subscribeAcksFromGun(
  username: string,
  onAck: (msgId: string) => void
): () => void {
  const clean = username.trim().toLowerCase();
  if (!clean) return () => {};
  let disposed = false;
  const sub = getGunRoot()
    .get('acks')
    .get(clean)
    .map()
    .on((raw: unknown) => {
      if (disposed || !raw || typeof raw !== 'object') return;
      const id = (raw as { id?: unknown }).id;
      if (typeof id === 'string' && id) {
        onAck(id);
      }
    });

  return () => {
    disposed = true;
    try {
      (sub as unknown as { off?: () => void })?.off?.();
    } catch {
      // Ignore off error
    }
  };
}

export interface GunImageViewEvent {
  id: string;
  viewedAt: number;
  expiresAt?: number;
}

export function pushImageViewToGun(
  senderUsername: string,
  msgId: string,
  viewedAt: number,
  expiresAt?: number
): Promise<boolean> {
  return trackGunWrite(pushImageViewToGunInternal(senderUsername, msgId, viewedAt, expiresAt));
}

async function pushImageViewToGunInternal(
  senderUsername: string,
  msgId: string,
  viewedAt: number,
  expiresAt?: number
): Promise<boolean> {
  const cleanSender = senderUsername.trim().toLowerCase();
  if (!cleanSender || !msgId) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

  await ensureRelayConnected(1400);
  await gunPutWithTimeout(
    getGunRoot().get('imgviews').get(cleanSender).get(msgId),
    {
      id: msgId,
      viewedAt,
      expiresAt: typeof expiresAt === 'number' && expiresAt > 0 ? expiresAt : 0,
      ts: Date.now(),
    },
    1000
  );
  return true;
}

export function subscribeImageViewsFromGun(
  username: string,
  onViewed: (ev: GunImageViewEvent) => void
): () => void {
  const clean = username.trim().toLowerCase();
  if (!clean) return () => {};
  let disposed = false;
  const viewsNode = getGunRoot().get('imgviews').get(clean);

  const handleRaw = (raw: unknown) => {
    if (disposed || !raw || typeof raw !== 'object') return;
    const rec = raw as { id?: unknown; viewedAt?: unknown; expiresAt?: unknown };
    if (typeof rec.id !== 'string' || !rec.id) return;
    const viewedAt = typeof rec.viewedAt === 'number' ? rec.viewedAt : Date.now();
    const expiresAt =
      typeof rec.expiresAt === 'number' && rec.expiresAt > 0 ? rec.expiresAt : undefined;
    onViewed({ id: rec.id, viewedAt, expiresAt });
  };

  const sub = viewsNode.map().on(handleRaw);
  const refresh = () => {
    if (disposed || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    viewsNode.map().once(handleRaw);
  };
  const initTimer = window.setTimeout(refresh, 600);
  const onOnline = () => window.setTimeout(refresh, 350);
  window.addEventListener('online', onOnline);

  return () => {
    disposed = true;
    window.clearTimeout(initTimer);
    window.removeEventListener('online', onOnline);
    try {
      (sub as unknown as { off?: () => void })?.off?.();
    } catch {
      // Ignore off error
    }
  };
}

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

const pushSubCache = new Map<string, { sub: StoredPushSubscription | null; fetchedAt: number }>();

export function publishPushSubscriptionToGun(
  username: string,
  sub: PushSubscriptionJSON
): Promise<boolean> {
  const clean = username.trim().toLowerCase();
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
  if (!clean || !endpoint || !p256dh || !auth) return Promise.resolve(false);

  pushSubCache.set(clean, { sub: { endpoint, keys: { p256dh, auth } }, fetchedAt: Date.now() });
  return trackGunWrite(
    (async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      await ensureRelayConnected(1200);
      await gunPutWithTimeout(
        getGunRoot().get('pushsubs').get(clean),
        {
          username: clean,
          endpoint,
          p256dh,
          auth,
          active: true,
          updatedAt: Date.now(),
        },
        1000
      );
      return true;
    })()
  );
}

export function removePushSubscriptionFromGun(username: string): Promise<void> {
  const clean = username.trim().toLowerCase();
  if (!clean) return Promise.resolve();
  pushSubCache.delete(clean);
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve();
  return gunPutWithTimeout(
    getGunRoot().get('pushsubs').get(clean),
    {
      username: clean,
      endpoint: '',
      p256dh: '',
      auth: '',
      active: false,
      updatedAt: Date.now(),
    },
    800
  );
}

export async function fetchPushSubscriptionFromGun(
  username: string
): Promise<StoredPushSubscription | null> {
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;

  const cached = pushSubCache.get(clean);
  if (cached && cached.sub && Date.now() - cached.fetchedAt < 60_000) {
    return cached.sub;
  }

  await ensureRelayConnected(1800);
  return new Promise<StoredPushSubscription | null>((resolve) => {
    let settled = false;
    let sub: { off?: () => void } | undefined;
    const finish = (val: StoredPushSubscription | null, shouldCache: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        sub?.off?.();
      } catch {
        // Ignore off error
      }
      if (shouldCache) {
        pushSubCache.set(clean, { sub: val, fetchedAt: Date.now() });
      }
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null, false), 2400);

    const handleRaw = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const rec = raw as Record<string, unknown>;
      if (rec.active === false) {
        finish(null, true);
        return;
      }
      const endpoint = typeof rec.endpoint === 'string' ? rec.endpoint.trim() : '';
      const p256dh = typeof rec.p256dh === 'string' ? rec.p256dh.trim() : '';
      const auth = typeof rec.auth === 'string' ? rec.auth.trim() : '';
      if (endpoint && p256dh && auth) {
        finish({ endpoint, keys: { p256dh, auth } }, true);
      }
    };

    try {
      const node = getGunRoot().get('pushsubs').get(clean);
      sub = node.on(handleRaw) as unknown as { off?: () => void } | undefined;
      node.once(handleRaw);
    } catch {
      finish(null, false);
    }
  });
}

const pushAllowCache = new Map<string, { allowed: boolean; fetchedAt: number }>();

async function computePushPairHash(
  receiverUsername: string,
  senderUsername: string
): Promise<string> {
  const rec = receiverUsername.trim().toLowerCase();
  const snd = senderUsername.trim().toLowerCase();
  const raw = `blinkqr_allow_v1:${rec}:${snd}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

export function publishPushAllowToGun(
  receiverUsername: string,
  senderUsername: string,
  allowed: boolean
): Promise<boolean> {
  const rec = receiverUsername.trim().toLowerCase();
  const snd = senderUsername.trim().toLowerCase();
  if (!rec || !snd) return Promise.resolve(false);

  return trackGunWrite(
    (async () => {
      const pairHash = await computePushPairHash(rec, snd);
      pushAllowCache.set(pairHash, { allowed, fetchedAt: Date.now() });
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      await ensureRelayConnected(2000);
      await gunPutWithTimeout(
        getGunRoot().get('pushallow').get(pairHash),
        {
          allowed,
          updatedAt: Date.now(),
        },
        1100
      );
      return true;
    })()
  );
}

export async function isRemotePushAllowedInGun(
  receiverUsername: string,
  senderUsername: string
): Promise<boolean> {
  const rec = receiverUsername.trim().toLowerCase();
  const snd = senderUsername.trim().toLowerCase();
  if (!rec || !snd) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

  const pairHash = await computePushPairHash(rec, snd);
  const cached = pushAllowCache.get(pairHash);
  if (cached) {
    const ttl = cached.allowed ? 25_000 : 4_000;
    if (Date.now() - cached.fetchedAt < ttl) {
      return cached.allowed;
    }
  }

  await ensureRelayConnected(1800);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let sub: { off?: () => void } | undefined;
    const finish = (val: boolean, shouldCache: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        sub?.off?.();
      } catch {
        // Ignore off error
      }
      if (shouldCache) {
        pushAllowCache.set(pairHash, { allowed: val, fetchedAt: Date.now() });
      }
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(false, false), 2200);

    const handleRaw = (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const val = (raw as { allowed?: unknown }).allowed;
      if (val === true) {
        finish(true, true);
      } else if (val === false) {
        finish(false, true);
      }
    };

    try {
      const node = getGunRoot().get('pushallow').get(pairHash);
      sub = node.on(handleRaw) as unknown as { off?: () => void } | undefined;
      node.once(handleRaw);
    } catch {
      finish(false, false);
    }
  });
}
