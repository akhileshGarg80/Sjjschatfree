import type { DeliveredInboxItem, MailboxItem, UserProfile } from '../types';

const MAILBOX_DB_NAME = 'blinkqr_mailbox_v1';
const MAILBOX_DB_VERSION = 1;
const OUTBOX_STORE = 'outbox_items';
const DELIVERED_STORE = 'delivered_inbox';
const DIRECTORY_STORE = 'directory';
const DEVICE_STATE_STORE = 'device_state';

function openMailboxDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MAILBOX_DB_NAME, MAILBOX_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
          const outbox = db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
          outbox.createIndex('by_recipient', 'toUsername', { unique: false });
          outbox.createIndex('by_sender', 'fromUsername', { unique: false });
        }
        if (!db.objectStoreNames.contains(DELIVERED_STORE)) {
          const delivered = db.createObjectStore(DELIVERED_STORE, { keyPath: 'id' });
          delivered.createIndex('by_owner', 'ownerUsername', { unique: false });
        }
        if (!db.objectStoreNames.contains(DIRECTORY_STORE)) {
          db.createObjectStore(DIRECTORY_STORE, { keyPath: 'username' });
        }
        if (!db.objectStoreNames.contains(DEVICE_STATE_STORE)) {
          db.createObjectStore(DEVICE_STATE_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setDeviceActiveUserForWorker(username: string | null): Promise<void> {
  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DEVICE_STATE_STORE, 'readwrite');
      const store = tx.objectStore(DEVICE_STATE_STORE);
      if (username) {
        store.put({ key: 'activeUsername', value: username });
        store.put({ key: 'lastOwnerUsername', value: username });
      } else {
        store.delete('activeUsername');
      }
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

export async function clearLastOwnerForWorkerIfMatch(username: string): Promise<void> {
  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DEVICE_STATE_STORE, 'readwrite');
      const store = tx.objectStore(DEVICE_STATE_STORE);
      store.delete('activeUsername');
      const getReq = store.get('lastOwnerUsername');
      getReq.onsuccess = () => {
        const rec = getReq.result as { key: string; value?: string } | undefined;
        if (rec?.value === username) {
          store.delete('lastOwnerUsername');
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

export async function syncDirectoryRecordToIdb(user: UserProfile): Promise<void> {
  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DIRECTORY_STORE, 'readwrite');
      tx.objectStore(DIRECTORY_STORE).put(user);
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

export async function removeDirectoryRecordFromIdb(username: string): Promise<void> {
  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DIRECTORY_STORE, 'readwrite');
      tx.objectStore(DIRECTORY_STORE).delete(username);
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

export async function enqueueMailboxItem(item: MailboxItem): Promise<void> {
  let itemToStore: MailboxItem = { ...item };
  if (item.kind === 'image' && item.blob && !item.imageData) {
    try {
      itemToStore.imageData = await item.blob.arrayBuffer();
      delete itemToStore.blob;
    } catch {
      // Fallback to keeping blob if arrayBuffer fails
    }
  }

  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).put(itemToStore);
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

  // Trigger Background Sync if supported so delivery runs even if user closes the tab.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const syncReg = reg as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      };
      if (syncReg.sync) {
        await syncReg.sync.register('blinkqr-deliver-mailbox').catch(() => {});
      }
      reg.active?.postMessage({ type: 'CHECK_MAILBOX' });
    } catch {
      // Service worker unavailable in restricted contexts
    }
  }
}

export async function drainPendingMailboxForUser(
  username: string
): Promise<MailboxItem[]> {
  const clean = username.trim().toLowerCase();
  if (!clean) return [];
  const db = await openMailboxDb();
  if (!db) return [];

  const collected: MailboxItem[] = [];
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([OUTBOX_STORE, DELIVERED_STORE], 'readwrite');
      const outbox = tx.objectStore(OUTBOX_STORE);
      const outboxIdx = outbox.index('by_recipient');
      const outReq = outboxIdx.getAll(clean);

      outReq.onsuccess = () => {
        const rows = (outReq.result ?? []) as MailboxItem[];
        for (const row of rows) {
          if (row && !row.delivered) {
            collected.push(row);
          }
          if (row?.id) {
            outbox.delete(row.id);
          }
        }
      };

      const deliveredStore = tx.objectStore(DELIVERED_STORE);
      const delIdx = deliveredStore.index('by_owner');
      const delReq = delIdx.getAll(clean);

      delReq.onsuccess = () => {
        const rows = (delReq.result ?? []) as DeliveredInboxItem[];
        for (const row of rows) {
          if (row) {
            collected.push(row);
          }
          if (row?.id) {
            deliveredStore.delete(row.id);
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

  // Deduplicate by message id and sort chronologically
  const seen = new Map<string, MailboxItem>();
  for (const item of collected) {
    seen.set(item.id, item);
  }
  return Array.from(seen.values()).sort((a, b) => a.ts - b.ts);
}

/**
 * Removes ONLY items addressed TO the deleted user (their own incoming inbox).
 * Outgoing items sent BY the deleted user to OTHER offline recipients are intentionally preserved
 * so those recipients still receive their chats & images when they come online!
 */
export async function clearOwnIncomingMailboxOnly(username: string): Promise<void> {
  const clean = username.trim().toLowerCase();
  if (!clean) return;
  const db = await openMailboxDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([OUTBOX_STORE, DELIVERED_STORE], 'readwrite');
      const outbox = tx.objectStore(OUTBOX_STORE);
      const outIdx = outbox.index('by_recipient');
      const outKeysReq = outIdx.getAllKeys(clean);
      outKeysReq.onsuccess = () => {
        for (const k of outKeysReq.result ?? []) {
          outbox.delete(k);
        }
      };

      const delivered = tx.objectStore(DELIVERED_STORE);
      const delIdx = delivered.index('by_owner');
      const delKeysReq = delIdx.getAllKeys(clean);
      delKeysReq.onsuccess = () => {
        for (const k of delKeysReq.result ?? []) {
          delivered.delete(k);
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

export async function removeOutboxItemById(id: string): Promise<void> {
  const db = await openMailboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([OUTBOX_STORE, DELIVERED_STORE], 'readwrite');
      tx.objectStore(OUTBOX_STORE).delete(id);
      tx.objectStore(DELIVERED_STORE).delete(id);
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

export async function listOutboxItemsBySender(username: string): Promise<MailboxItem[]> {
  const clean = username.trim().toLowerCase();
  if (!clean) return [];
  const db = await openMailboxDb();
  if (!db) return [];
  return new Promise<MailboxItem[]>((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const idx = tx.objectStore(OUTBOX_STORE).index('by_sender');
      const req = idx.getAll(clean);
      req.onsuccess = () => {
        const rows = (req.result ?? []) as MailboxItem[];
        resolve(rows.filter((r) => r && !r.delivered).sort((a, b) => a.ts - b.ts));
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
      tx.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}
