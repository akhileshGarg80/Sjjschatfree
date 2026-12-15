const MEDIA_DB_NAME = 'blinkqr_media_v1';
const MEDIA_STORE_NAME = 'images';
const AUTO_SAVE_KEY = 'blinkqr_autosave_images_v1';

const MAX_HD_FALLBACK_DIMENSION = 2560;
const MAX_ORIGINAL_BYTES = 8 * 1024 * 1024; // Keep original HD files untouched up to 8 MB
const THUMB_DIMENSION = 120;
// PeerJS JsonDataConnection enforces chunkedMTU = 16,300 bytes; 12,000 chars keeps every JSON packet safely under limit.
export const IMAGE_CHUNK_CHARS = 12_000;

export interface PreparedImage {
  blob: Blob;
  thumbDataUrl: string;
  width: number;
  height: number;
  mime: string;
  fileName: string;
}

export interface StoredMediaRecord {
  id: string;
  peerId: string;
  ownerUsername?: string;
  blob: Blob;
  fileName: string;
  mime: string;
  ts: number;
}

// Runtime in-memory cache so active chats display and save images immediately without touching disk in browser/guest mode.
const runtimeBlobs = new Map<string, { blob: Blob; url: string; fileName: string }>();

export function registerRuntimeMedia(id: string, blob: Blob, fileName: string): string {
  const existing = runtimeBlobs.get(id);
  if (existing) {
    if (existing.blob === blob) return existing.url;
    URL.revokeObjectURL(existing.url);
  }
  const url = URL.createObjectURL(blob);
  runtimeBlobs.set(id, { blob, url, fileName });
  return url;
}

export function getRuntimeMedia(id: string): { blob: Blob; url: string; fileName: string } | undefined {
  return runtimeBlobs.get(id);
}

export function revokeRuntimeMedia(id: string): void {
  const entry = runtimeBlobs.get(id);
  if (entry) {
    URL.revokeObjectURL(entry.url);
    runtimeBlobs.delete(id);
  }
}

export function clearAllRuntimeMedia(): void {
  runtimeBlobs.forEach((entry) => {
    URL.revokeObjectURL(entry.url);
  });
  runtimeBlobs.clear();
}

export function loadAutoSavePreference(): boolean {
  try {
    const val = window.localStorage.getItem(AUTO_SAVE_KEY);
    if (val === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveAutoSavePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_SAVE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function normalizeImageFileName(rawName: string, mime: string): string {
  const ext =
    mime === 'image/png'
      ? 'png'
      : mime === 'image/webp'
        ? 'webp'
        : mime === 'image/gif'
          ? 'gif'
          : 'jpg';
  const base = rawName
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  return base ? `${base}-${stamp.slice(-4)}.${ext}` : `blinkqr-${stamp}.${ext}`;
}

async function decodeImageSource(
  file: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => bitmap.close(),
      };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          close: () => bitmap.close(),
        };
      } catch {
        // Fallback to HTMLImageElement
      }
    }
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = objUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(objUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objUrl);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Canvas export failed'));
        }
      },
      mime,
      quality
    );
  });
}

const DIRECT_HD_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export async function prepareImageForSend(file: File): Promise<PreparedImage> {
  const isDirectMime = DIRECT_HD_MIMES.has(file.type.toLowerCase());
  const keepOriginal = isDirectMime && file.size > 0 && file.size <= MAX_ORIGINAL_BYTES;

  let source: Awaited<ReturnType<typeof decodeImageSource>> | null = null;
  try {
    source = await decodeImageSource(file);
  } catch {
    // Even if preview decoding fails (e.g. unusual format), still send the raw file untouched.
    const mime = file.type || 'image/jpeg';
    return {
      blob: file,
      thumbDataUrl: '',
      width: 0,
      height: 0,
      mime,
      fileName: normalizeImageFileName(file.name || 'photo', mime),
    };
  }

  try {
    const origW = Math.max(1, source.width);
    const origH = Math.max(1, source.height);

    // Build tiny preview thumbnail (~2-3KB) so receiver sees the image instantaneously before HD chunks finish.
    const thumbScale = Math.min(1, THUMB_DIMENSION / Math.max(origW, origH));
    const thumbW = Math.max(1, Math.round(origW * thumbScale));
    const thumbH = Math.max(1, Math.round(origH * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const thumbCtx = thumbCanvas.getContext('2d');
    let thumbDataUrl = '';
    if (thumbCtx) {
      thumbCtx.drawImage(
        (() => {
          const c = document.createElement('canvas');
          c.width = thumbW;
          c.height = thumbH;
          const cx = c.getContext('2d');
          if (cx) source.draw(cx, thumbW, thumbH);
          return c;
        })(),
        0,
        0
      );
      thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.5);
      if (thumbDataUrl.length > 5500) {
        thumbDataUrl = '';
      }
    }

    if (keepOriginal) {
      const mime = file.type || 'image/jpeg';
      return {
        blob: file,
        thumbDataUrl,
        width: origW,
        height: origH,
        mime,
        fileName: normalizeImageFileName(file.name || 'photo', mime),
      };
    }

    // Only downscale/convert oversized (>8MB) or exotic camera formats (e.g. HEIC) while keeping crisp 2.5K HD.
    const scale = Math.min(1, MAX_HD_FALLBACK_DIMENSION / Math.max(origW, origH));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));
    const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';

    const mainCanvas = document.createElement('canvas');
    mainCanvas.width = targetW;
    mainCanvas.height = targetH;
    const mainCtx = mainCanvas.getContext('2d');
    if (!mainCtx) {
      const mime = file.type || 'image/jpeg';
      return {
        blob: file,
        thumbDataUrl,
        width: origW,
        height: origH,
        mime,
        fileName: normalizeImageFileName(file.name || 'photo', mime),
      };
    }
    if (outputMime === 'image/jpeg') {
      mainCtx.fillStyle = '#FFFFFF';
      mainCtx.fillRect(0, 0, targetW, targetH);
    }
    source.draw(mainCtx, targetW, targetH);

    const blob = await canvasToBlob(mainCanvas, outputMime, 0.92);
    const finalMime = blob.type || outputMime;
    return {
      blob,
      thumbDataUrl,
      width: targetW,
      height: targetH,
      mime: finalMime,
      fileName: normalizeImageFileName(file.name || 'photo', finalMime),
    };
  } finally {
    source.close();
  }
}

const MAX_RELAY_IMAGE_BYTES = 420 * 1024;
const MAX_RELAY_DIMENSION = 1440;

export async function prepareRelayImageCopy(
  blob: Blob,
  preferredMime: string
): Promise<{ blob: Blob; mime: string }> {
  if (blob.size > 0 && blob.size <= MAX_RELAY_IMAGE_BYTES) {
    return { blob, mime: preferredMime || blob.type || 'image/jpeg' };
  }
  try {
    const source = await decodeImageSource(blob);
    try {
      const origW = Math.max(1, source.width);
      const origH = Math.max(1, source.height);
      const scale = Math.min(1, MAX_RELAY_DIMENSION / Math.max(origW, origH));
      const targetW = Math.max(1, Math.round(origW * scale));
      const targetH = Math.max(1, Math.round(origH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob, mime: preferredMime || blob.type || 'image/jpeg' };
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      source.draw(ctx, targetW, targetH);

      let outBlob = await canvasToBlob(canvas, 'image/jpeg', 0.8);
      if (outBlob.size > MAX_RELAY_IMAGE_BYTES) {
        outBlob = await canvasToBlob(canvas, 'image/jpeg', 0.65);
      }
      return { blob: outBlob, mime: 'image/jpeg' };
    } finally {
      source.close();
    }
  } catch {
    return { blob, mime: preferredMime || blob.type || 'image/jpeg' };
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime || 'image/jpeg' });
}

export function sliceIntoChunks(str: string, chunkSize = IMAGE_CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  for (let offset = 0; offset < str.length; offset += chunkSize) {
    chunks.push(str.slice(offset, offset + chunkSize));
  }
  return chunks.length > 0 ? chunks : [''];
}

export function triggerDirectDownload(blob: Blob, fileName: string): boolean {
  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || `blinkqr-${Date.now()}.jpg`;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

export async function saveImageToGallery(blob: Blob, fileName: string): Promise<boolean> {
  const safeName = fileName || `blinkqr-${Date.now()}.jpg`;
  const mime = blob.type || 'image/jpeg';

  // On iOS/iPadOS, the native Share sheet offers "Save Image" straight into Photos.
  if (isIOSDevice() && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], safeName, { type: mime });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: safeName });
        return true;
      }
    } catch {
      // User dismissed or share unavailable; fall back to direct download.
    }
  }

  return triggerDirectDownload(blob, safeName);
}

// Serialized auto-download queue with brief spacing so multi-image bursts save cleanly without browser throttling.
const autoDownloadQueue: Array<{ blob: Blob; fileName: string }> = [];
let autoDownloadActive = false;

export function enqueueAutoGallerySave(blob: Blob, fileName: string): boolean {
  if (isIOSDevice()) {
    // iOS Safari blocks programmatic background file downloads without a user tap; user can tap Save in chat/lightbox.
    return false;
  }
  autoDownloadQueue.push({ blob, fileName });
  if (!autoDownloadActive) {
    autoDownloadActive = true;
    const drain = () => {
      const next = autoDownloadQueue.shift();
      if (!next) {
        autoDownloadActive = false;
        return;
      }
      triggerDirectDownload(next.blob, next.fileName);
      window.setTimeout(drain, 240);
    };
    drain();
  }
  return true;
}

// IndexedDB persistence for installed PWA mode (keeps localStorage lean and fast).
function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
          const store = db.createObjectStore(MEDIA_STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_peer', 'peerId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function persistMediaRecord(record: StoredMediaRecord): Promise<void> {
  let cleanBlob = record.blob;
  try {
    const buf = await record.blob.arrayBuffer();
    cleanBlob = new Blob([buf], { type: record.mime || record.blob.type || 'image/jpeg' });
  } catch {
    // Keep original blob if arrayBuffer fails
  }
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      tx.objectStore(MEDIA_STORE_NAME).put({ ...record, blob: cleanBlob });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadAllPersistedMedia(): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const db = await openMediaDb();
  if (!db) return result;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
      const req = tx.objectStore(MEDIA_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as StoredMediaRecord[];
        for (const row of rows) {
          if (row && row.id && row.blob instanceof Blob) {
            const url = registerRuntimeMedia(row.id, row.blob, row.fileName);
            result.set(row.id, url);
          }
        }
        db.close();
        resolve();
      };
      req.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
  return result;
}

export async function deletePersistedMediaById(id: string): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      tx.objectStore(MEDIA_STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function deletePersistedMediaByPeer(peerId: string): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const index = store.index('by_peer');
      const req = index.getAllKeys(peerId);
      req.onsuccess = () => {
        const keys = req.result ?? [];
        for (const key of keys) {
          if (typeof key === 'string') revokeRuntimeMedia(key);
          store.delete(key);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearPersistedMediaForOwner(ownerUsername: string): Promise<void> {
  const clean = ownerUsername.trim().toLowerCase();
  if (!clean) return;
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as StoredMediaRecord[];
        for (const row of rows) {
          if (row && row.ownerUsername === clean) {
            revokeRuntimeMedia(row.id);
            store.delete(row.id);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearAllPersistedMedia(): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      tx.objectStore(MEDIA_STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function migrateMediaOwner(
  oldOwnerUsername: string,
  newOwnerUsername: string
): Promise<void> {
  const oldClean = oldOwnerUsername.trim().toLowerCase();
  const newClean = newOwnerUsername.trim().toLowerCase();
  if (!oldClean || !newClean || oldClean === newClean) return;
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as StoredMediaRecord[];
        for (const row of rows) {
          if (row && row.ownerUsername === oldClean) {
            store.put({ ...row, ownerUsername: newClean });
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function migratePersistedMediaPeer(
  oldPeerId: string,
  newPeerId: string
): Promise<void> {
  if (!oldPeerId || !newPeerId || oldPeerId === newPeerId) return;
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const index = store.index('by_peer');
      const req = index.getAll(oldPeerId);
      req.onsuccess = () => {
        const rows = (req.result ?? []) as StoredMediaRecord[];
        for (const row of rows) {
          if (row) {
            store.put({ ...row, peerId: newPeerId });
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

