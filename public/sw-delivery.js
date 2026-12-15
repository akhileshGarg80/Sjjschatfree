// Background offline delivery script loaded by the BlinkQR Workbox Service Worker.
// Runs in the background on sync / periodicsync / wake to deliver queued chats & images
// to the recipient even before they open the app.

const MAILBOX_DB = 'blinkqr_mailbox_v1';
const OUTBOX_STORE = 'outbox_items';
const DELIVERED_STORE = 'delivered_inbox';
const DEVICE_STATE_STORE = 'device_state';

function openSwDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MAILBOX_DB, 1);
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
        if (!db.objectStoreNames.contains('directory')) {
          db.createObjectStore('directory', { keyPath: 'username' });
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

function isSwPeerAllowed(allowedEntry, peerId, username) {
  if (!allowedEntry || typeof allowedEntry !== 'object') return false;
  const peerIds = Array.isArray(allowedEntry.peerIds) ? allowedEntry.peerIds : [];
  const usernames = Array.isArray(allowedEntry.usernames) ? allowedEntry.usernames : [];
  if (peerId && peerIds.includes(peerId)) return true;
  const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (cleanUser && usernames.includes(cleanUser)) return true;
  if (typeof peerId === 'string' && peerId.startsWith('bqr-u-')) {
    const inferred = peerId.slice(6).toLowerCase();
    if (inferred && usernames.includes(inferred)) return true;
  }
  return false;
}

async function processPendingDeliveries() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const db = await openSwDb();
  if (!db) return;

  try {
    const { candidateUsernames, notificationsEnabled, allowedNotifPeers } = await new Promise((resolve) => {
      try {
        const tx = db.transaction([DEVICE_STATE_STORE, 'directory'], 'readonly');
        const stateStore = tx.objectStore(DEVICE_STATE_STORE);
        const dirStore = tx.objectStore('directory');
        const activeReq = stateStore.get('activeUsername');
        const ownerReq = stateStore.get('lastOwnerUsername');
        const notifReq = stateStore.get('notificationsEnabled');
        const allowedReq = stateStore.get('allowedNotifPeers');
        const allDirReq = dirStore.getAll();
        let activeVal = null;
        let ownerVal = null;
        let notifVal = undefined;
        let allowedVal = null;
        let dirRows = [];
        activeReq.onsuccess = () => {
          activeVal = activeReq.result && activeReq.result.value ? activeReq.result.value : null;
        };
        ownerReq.onsuccess = () => {
          ownerVal = ownerReq.result && ownerReq.result.value ? ownerReq.result.value : null;
        };
        notifReq.onsuccess = () => {
          notifVal = notifReq.result ? notifReq.result.value : undefined;
        };
        allowedReq.onsuccess = () => {
          allowedVal = allowedReq.result ? allowedReq.result.value : null;
        };
        allDirReq.onsuccess = () => {
          dirRows = allDirReq.result || [];
        };
        tx.oncomplete = () => {
          const validDirSet = new Set(
            dirRows.filter((u) => u && u.username).map((u) => u.username)
          );
          const enabled = notifVal !== false;
          const primary = activeVal || ownerVal;
          if (primary && (validDirSet.size === 0 || validDirSet.has(primary))) {
            resolve({ candidateUsernames: [primary], notificationsEnabled: enabled, allowedNotifPeers: allowedVal });
            return;
          }
          const localOwners = dirRows
            .filter((u) => u && u.username && u.source !== 'remote')
            .map((u) => u.username);
          resolve({ candidateUsernames: localOwners, notificationsEnabled: enabled, allowedNotifPeers: allowedVal });
        };
        tx.onerror = () => resolve({ candidateUsernames: [], notificationsEnabled: true, allowedNotifPeers: null });
      } catch {
        resolve({ candidateUsernames: [], notificationsEnabled: true, allowedNotifPeers: null });
      }
    });

    if (!candidateUsernames || candidateUsernames.length === 0) return;

    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    let hasFocusedClient = false;
    for (const client of clients) {
      if (client.focused) hasFocusedClient = true;
    }

    for (const targetUsername of candidateUsernames) {
      const pendingItems = await new Promise((resolve) => {
        try {
          const tx = db.transaction([OUTBOX_STORE, DELIVERED_STORE], 'readwrite');
          const outbox = tx.objectStore(OUTBOX_STORE);
          const delivered = tx.objectStore(DELIVERED_STORE);
          const idx = outbox.index('by_recipient');
          const req = idx.getAll(targetUsername);
          const moved = [];
          req.onsuccess = () => {
            const rows = req.result || [];
            for (const row of rows) {
              if (row && !row.delivered) {
                moved.push(row);
                delivered.put(Object.assign({}, row, { ownerUsername: targetUsername, delivered: true }));
                outbox.delete(row.id);
              }
            }
          };
          tx.oncomplete = () => resolve(moved);
          tx.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });

      if (!pendingItems || pendingItems.length === 0) continue;

      for (const client of clients) {
        client.postMessage({
          type: 'MAILBOX_DELIVERED',
          username: targetUsername,
          count: pendingItems.length,
        });
      }

      const allowedItems = pendingItems.filter((row) =>
        isSwPeerAllowed(allowedNotifPeers, row.fromPeerId, row.fromUsername)
      );

      if (
        notificationsEnabled &&
        allowedItems.length > 0 &&
        !hasFocusedClient &&
        self.registration &&
        typeof self.registration.showNotification === 'function' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        // Group notifications per sender so EVERY enabled contact gets their own tray notification
        const bySender = new Map();
        for (const row of allowedItems) {
          const senderKey = row.fromPeerId || row.fromUsername || targetUsername;
          const bucket = bySender.get(senderKey) || [];
          bucket.push(row);
          bySender.set(senderKey, bucket);
        }

        for (const [senderKey, list] of bySender.entries()) {
          const latest = list[list.length - 1];
          const senderLabel = latest.fromDisplayName || `@${latest.fromUsername}`;
          const body =
            list.length > 1
              ? `${list.length} new messages & photos`
              : latest.kind === 'image'
                ? 'Sent you a photo'
                : latest.text;

          await self.registration.showNotification(senderLabel, {
            body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: `blinkqr-chat-${senderKey}`,
            renotify: true,
            vibrate: [160, 70, 160],
            data: {
              url: latest.fromPeerId ? `/?openChat=${encodeURIComponent(latest.fromPeerId)}` : '/',
              peerId: latest.fromPeerId || null,
            },
          });
        }
      }
    }
  } finally {
    db.close();
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'blinkqr-deliver-mailbox') {
    event.waitUntil(processPendingDeliveries());
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'blinkqr-deliver-mailbox') {
    event.waitUntil(processPendingDeliveries());
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CHECK_MAILBOX') {
    event.waitUntil(processPendingDeliveries());
  }
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let enabled = true;
      let allowedNotifPeers = null;
      const db = await openSwDb();
      if (db) {
        try {
          const state = await new Promise((resolve) => {
            try {
              const tx = db.transaction([DEVICE_STATE_STORE], 'readonly');
              const store = tx.objectStore(DEVICE_STATE_STORE);
              const notifReq = store.get('notificationsEnabled');
              const allowedReq = store.get('allowedNotifPeers');
              let notifVal = true;
              let allowedVal = null;
              notifReq.onsuccess = () => {
                notifVal = notifReq.result ? notifReq.result.value !== false : true;
              };
              allowedReq.onsuccess = () => {
                allowedVal = allowedReq.result ? allowedReq.result.value : null;
              };
              tx.oncomplete = () => resolve({ enabled: notifVal, allowedNotifPeers: allowedVal });
              tx.onerror = () => resolve({ enabled: true, allowedNotifPeers: null });
            } catch {
              resolve({ enabled: true, allowedNotifPeers: null });
            }
          });
          enabled = state.enabled;
          allowedNotifPeers = state.allowedNotifPeers;
        } finally {
          db.close();
        }
      }
      if (!enabled) return;

      let data = {};
      if (event.data) {
        try {
          data = event.data.json();
        } catch {
          data = { body: event.data.text() };
        }
      }

      const title = typeof data.title === 'string' && data.title ? data.title : 'BlinkQR';
      const body = typeof data.body === 'string' && data.body ? data.body : 'New message received';
      const peerId = typeof data.peerId === 'string' && data.peerId ? data.peerId : null;
      const fromUsername =
        typeof data.fromUsername === 'string' && data.fromUsername ? data.fromUsername : null;

      if ((peerId || fromUsername) && !isSwPeerAllowed(allowedNotifPeers, peerId, fromUsername)) {
        return;
      }

      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.focused && client.visibilityState === 'visible') {
          client.postMessage({ type: 'PUSH_RECEIVED', peerId });
          return;
        }
      }

      await self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: peerId ? `blinkqr-chat-${peerId}` : 'blinkqr-push',
        renotify: true,
        vibrate: [160, 70, 160],
        data: {
          url: peerId ? `/?openChat=${encodeURIComponent(peerId)}` : '/',
          peerId,
        },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const peerId = typeof data.peerId === 'string' && data.peerId ? data.peerId : null;
  const targetUrl =
    typeof data.url === 'string' && data.url
      ? data.url
      : peerId
        ? `/?openChat=${encodeURIComponent(peerId)}`
        : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if (peerId) {
            client.postMessage({ type: 'OPEN_CHAT', peerId });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
