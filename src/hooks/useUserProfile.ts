import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GossipUserRecord, UserProfile } from '../types';
import { loadSavedThreads, persistSavedThreads, clearPersistedThreads } from '../utils/chatStorage';
import { clearPersistedMediaForOwner, migrateMediaOwner } from '../utils/imageMedia';
import {
  clearLastOwnerForWorkerIfMatch,
  clearOwnIncomingMailboxOnly,
  setDeviceActiveUserForWorker,
} from '../utils/mailboxStorage';
import { migrateNotificationOwner } from '../utils/notifications';
import {
  checkRemoteUsernameExists,
  clearInboxInGun,
  flushPendingGunWrites,
  forceGunReconnect,
  publishUserRedirectToGun,
  publishUserToGun,
  removeUserFromGun,
  subscribeGlobalDirectory,
} from '../utils/gunRelay';
import {
  loadActiveUsername,
  loadDirectory,
  mergeGossipUsers,
  normalizeUsername,
  openSyncBus,
  postSyncBusEvent,
  removeDirectoryUser,
  removeRemoteDirectoryUser,
  saveActiveUsername,
  upsertDirectoryUser,
  usernameToPeerId,
  validateUsernameFormat,
} from '../utils/userDirectory';

export interface UsernameCheckResult {
  available: boolean;
  normalized: string;
  reason?: string;
}

export function useUserProfile() {
  const [directory, setDirectory] = useState<Record<string, UserProfile>>(() => loadDirectory());
  const [activeUsername, setActiveUsername] = useState<string | null>(() => {
    const active = loadActiveUsername();
    if (!active) return null;
    const dir = loadDirectory();
    return dir[active] ? active : null;
  });

  const currentUser = useMemo<UserProfile | null>(() => {
    if (!activeUsername) return null;
    return directory[activeUsername] ?? null;
  }, [activeUsername, directory]);

  // Keep Service Worker device_state in sync with active user
  useEffect(() => {
    void setDeviceActiveUserForWorker(activeUsername);
  }, [activeUsername]);

  // Mark active user online/offline based on network, lifecycle & GunJS presence heartbeat
  useEffect(() => {
    if (!activeUsername) return;
    const syncPresence = (online: boolean) => {
      if (online) {
        forceGunReconnect();
      }
      const existing = loadDirectory()[activeUsername];
      if (!existing) return;
      const now = Date.now();
      const nextUser: UserProfile = {
        ...existing,
        online,
        lastSeen: now,
      };
      setDirectory(upsertDirectoryUser(nextUser));
      publishUserToGun(nextUser);
      postSyncBusEvent({
        type: 'presence',
        username: activeUsername,
        online,
        ts: now,
      });
    };

    syncPresence(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const onOnline = () => syncPresence(true);
    const onOffline = () => syncPresence(false);
    const onPageHide = () => syncPresence(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncPresence(navigator.onLine);
      }
    };

    const heartbeatTimer = window.setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        syncPresence(true);
      }
    }, 25_000);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeUsername]);

  // Listen for cross-tab directory updates AND global GunDB decentralized user directory
  useEffect(() => {
    const bus = openSyncBus();
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'blinkqr_user_directory_v1') {
        setDirectory(loadDirectory());
      }
    };
    window.addEventListener('storage', handleStorage);

    if (bus) {
      bus.onmessage = (ev) => {
        const msg = ev.data as { type?: string };
        if (msg?.type === 'directory-updated' || msg?.type === 'presence') {
          setDirectory(loadDirectory());
        }
      };
    }

    const unsubscribeGun = subscribeGlobalDirectory(
      (records) => {
        if (records.length > 0) {
          setDirectory(mergeGossipUsers(records));
        }
      },
      (removedUsername) => {
        setDirectory(removeRemoteDirectoryUser(removedUsername));
      }
    );

    return () => {
      unsubscribeGun();
      window.removeEventListener('storage', handleStorage);
      bus?.close();
    };
  }, []);

  const checkUsernameAvailable = useCallback(
    async (rawUsername: string, excludeCurrent = false): Promise<UsernameCheckResult> => {
      const formatError = validateUsernameFormat(rawUsername);
      const clean = normalizeUsername(rawUsername);
      if (formatError) {
        return { available: false, normalized: clean, reason: formatError };
      }

      const dir = loadDirectory();
      const existing = dir[clean];
      if (existing && (!excludeCurrent || clean !== activeUsername)) {
        return {
          available: false,
          normalized: clean,
          reason: `@${clean} is already registered. Choose another username.`,
        };
      }

      if (excludeCurrent && clean === activeUsername) {
        return { available: true, normalized: clean };
      }

      const remoteExists = await checkRemoteUsernameExists(clean);
      if (remoteExists) {
        return {
          available: false,
          normalized: clean,
          reason: `@${clean} is already registered globally. Choose another username.`,
        };
      }

      return { available: true, normalized: clean };
    },
    [activeUsername]
  );

  const createProfile = useCallback(
    async (
      rawUsername: string,
      rawDisplayName?: string
    ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      const check = await checkUsernameAvailable(rawUsername, false);
      if (!check.available) {
        return { ok: false, error: check.reason || 'Username unavailable.' };
      }

      const now = Date.now();
      const cleanDisplay = (rawDisplayName || '').trim().slice(0, 28) || check.normalized;
      const newUser: UserProfile = {
        username: check.normalized,
        displayName: cleanDisplay,
        peerId: usernameToPeerId(check.normalized),
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: now,
        createdAt: now,
        source: 'local',
      };

      const nextDir = upsertDirectoryUser(newUser);
      setDirectory(nextDir);
      saveActiveUsername(check.normalized);
      setActiveUsername(check.normalized);
      await setDeviceActiveUserForWorker(check.normalized);
      publishUserToGun(newUser);
      postSyncBusEvent({ type: 'directory-updated', ts: now });

      return { ok: true, user: newUser };
    },
    [checkUsernameAvailable]
  );

  const signInWithUsername = useCallback(
    async (rawUsername: string): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      const clean = normalizeUsername(rawUsername);
      if (!clean || clean.length < 3) {
        return { ok: false, error: 'Enter a valid username (at least 3 characters).' };
      }
      const dir = loadDirectory();
      const found = dir[clean];
      if (!found || found.source === 'remote') {
        return {
          ok: false,
          error: `No profile found for @${clean} on this device. Create a new profile instead.`,
        };
      }

      const updatedUser: UserProfile = {
        ...found,
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: Date.now(),
        source: 'local',
      };
      const nextDir = upsertDirectoryUser(updatedUser);
      setDirectory(nextDir);
      saveActiveUsername(clean);
      setActiveUsername(clean);
      await setDeviceActiveUserForWorker(clean);
      publishUserToGun(updatedUser);
      postSyncBusEvent({ type: 'directory-updated', ts: Date.now() });

      return { ok: true, user: updatedUser };
    },
    []
  );

  const updateProfile = useCallback(
    async (
      rawNextUsername: string,
      rawNextDisplayName: string,
      onBeforeCommit?: (prevUser: UserProfile, nextUser: UserProfile) => Promise<void> | void
    ): Promise<{ ok: boolean; error?: string; user?: UserProfile; previousUser?: UserProfile }> => {
      if (!activeUsername || !currentUser) {
        return { ok: false, error: 'Not signed in.' };
      }
      const check = await checkUsernameAvailable(rawNextUsername, true);
      if (!check.available) {
        return { ok: false, error: check.reason || 'Username unavailable.' };
      }

      const cleanDisplay =
        rawNextDisplayName.trim().slice(0, 28) || check.normalized;
      const oldUsername = activeUsername;
      const newUsername = check.normalized;
      const now = Date.now();

      const updatedUser: UserProfile = {
        ...currentUser,
        username: newUsername,
        displayName: cleanDisplay,
        peerId: usernameToPeerId(newUsername),
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: now,
        source: 'local',
      };

      const changed =
        newUsername !== oldUsername || cleanDisplay !== currentUser.displayName;
      if (changed && onBeforeCommit) {
        await onBeforeCommit(currentUser, updatedUser);
      }

      if (newUsername !== oldUsername) {
        const oldThreads = loadSavedThreads(oldUsername);
        persistSavedThreads(oldThreads, newUsername);
        clearPersistedThreads(oldUsername);
        await migrateMediaOwner(oldUsername, newUsername);
        migrateNotificationOwner(oldUsername, newUsername);
        removeDirectoryUser(oldUsername);
        void removeUserFromGun(oldUsername);
        void publishUserRedirectToGun(
          oldUsername,
          newUsername,
          updatedUser.peerId,
          cleanDisplay
        );
      }

      const nextDir = upsertDirectoryUser(updatedUser);
      setDirectory(nextDir);
      saveActiveUsername(newUsername);
      setActiveUsername(newUsername);
      await setDeviceActiveUserForWorker(newUsername);
      publishUserToGun(updatedUser);
      postSyncBusEvent({ type: 'directory-updated', ts: now });

      return { ok: true, user: updatedUser, previousUser: currentUser };
    },
    [activeUsername, checkUsernameAvailable, currentUser]
  );

  const logout = useCallback(async () => {
    if (activeUsername && currentUser) {
      const offlineUser: UserProfile = {
        ...currentUser,
        online: false,
        lastSeen: Date.now(),
      };
      const nextDir = upsertDirectoryUser(offlineUser);
      setDirectory(nextDir);
      publishUserToGun(offlineUser);
      postSyncBusEvent({
        type: 'presence',
        username: activeUsername,
        online: false,
        ts: Date.now(),
      });
    }
    saveActiveUsername(null);
    setActiveUsername(null);
    await setDeviceActiveUserForWorker(null);
  }, [activeUsername, currentUser]);

  /**
   * Permanently deletes ONLY the current user's account, threads, media, and incoming inbox.
   * Crucially preserves any undelivered outbox messages/images already queued for OTHER recipients
   * (in both local IndexedDB and GunDB relay) so offline recipients receive them immediately when online.
   */
  const deleteAccount = useCallback(async () => {
    if (!activeUsername) return;
    const target = activeUsername;
    await flushPendingGunWrites(4000);
    const nextDir = removeDirectoryUser(target);
    setDirectory(nextDir);
    clearPersistedThreads(target);
    await clearPersistedMediaForOwner(target);
    await clearOwnIncomingMailboxOnly(target);
    await clearLastOwnerForWorkerIfMatch(target);
    await Promise.all([removeUserFromGun(target), clearInboxInGun(target)]);
    saveActiveUsername(null);
    setActiveUsername(null);
    postSyncBusEvent({ type: 'directory-updated', ts: Date.now() });
  }, [activeUsername]);

  const mergeDiscoveredUsers = useCallback((records: GossipUserRecord[]) => {
    if (!records || records.length === 0) return;
    const merged = mergeGossipUsers(records);
    setDirectory(merged);
  }, []);

  const ensureDiscoveredUser = useCallback(
    (username: string, displayName?: string, peerId?: string, online = false) => {
      const clean = normalizeUsername(username);
      if (!clean || clean.length < 3 || clean === activeUsername) return;
      const existing = loadDirectory()[clean];
      const nextDir = upsertDirectoryUser({
        username: clean,
        displayName: (displayName || existing?.displayName || clean).slice(0, 28),
        peerId: peerId || existing?.peerId || usernameToPeerId(clean),
        online: online || Boolean(existing?.online),
        lastSeen: existing?.lastSeen || Date.now(),
        createdAt: existing?.createdAt || Date.now(),
        lang: existing?.lang,
        source: existing?.source || 'remote',
      });
      setDirectory(nextDir);
    },
    [activeUsername]
  );

  const getDirectorySnapshot = useCallback((): GossipUserRecord[] => {
    const dir = loadDirectory();
    return Object.values(dir).map((u) => ({
      username: u.username,
      displayName: u.displayName,
      peerId: u.peerId,
      online: u.online,
      lastSeen: u.lastSeen,
      lang: u.lang,
    }));
  }, []);

  const [presenceTick, setPresenceTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setPresenceTick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const allOtherUsers = useMemo(() => {
    const now = Date.now();
    void presenceTick;
    return Object.values(directory)
      .filter((u) => u.username !== activeUsername)
      .map((u) => ({
        ...u,
        online: Boolean(u.online && (u.source === 'local' || now - u.lastSeen < 90_000)),
      }))
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.lastSeen - a.lastSeen;
      });
  }, [directory, activeUsername, presenceTick]);

  const onlineUsers = useMemo(
    () => allOtherUsers.filter((u) => u.online),
    [allOtherUsers]
  );

  const localSavedProfiles = useMemo(
    () =>
      Object.values(directory)
        .filter((u) => u.source !== 'remote')
        .sort((a, b) => b.lastSeen - a.lastSeen),
    [directory]
  );

  return {
    currentUser,
    activeUsername,
    directory,
    allOtherUsers,
    onlineUsers,
    localSavedProfiles,
    checkUsernameAvailable,
    createProfile,
    signInWithUsername,
    updateProfile,
    logout,
    deleteAccount,
    mergeDiscoveredUsers,
    ensureDiscoveredUser,
    getDirectorySnapshot,
  };
}
