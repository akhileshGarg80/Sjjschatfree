import { Globe, MessageCircle, Search, UserPlus, Wifi, WifiOff, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { UserProfile } from '../types';
import { formatThreadTime, getAvatarGradient, getInitials } from '../utils/chatStorage';
import { normalizeUsername, usernameToPeerId, validateUsernameFormat } from '../utils/userDirectory';

interface OnlineUsersViewProps {
  currentUser: UserProfile | null;
  allUsers: UserProfile[];
  onStartChatWithUser: (user: {
    peerId: string;
    displayName: string;
    username: string;
  }) => void;
  onOpenProfileModal: () => void;
}

export function OnlineUsersView({
  currentUser,
  allUsers,
  onStartChatWithUser,
  onOpenProfileModal,
}: OnlineUsersViewProps) {
  const [query, setQuery] = useState('');

  const trimmed = query.trim();
  const normalizedQuery = normalizeUsername(trimmed);

  const filtered = useMemo(() => {
    if (!trimmed) return allUsers;
    const qLower = trimmed.toLowerCase().replace(/^@+/, '');
    return allUsers.filter(
      (u) =>
        u.username.includes(qLower) ||
        u.displayName.toLowerCase().includes(qLower)
    );
  }, [allUsers, trimmed]);

  const onlineList = useMemo(() => filtered.filter((u) => u.online), [filtered]);
  const offlineList = useMemo(() => filtered.filter((u) => !u.online), [filtered]);

  const totalOnlineCount = useMemo(
    () => allUsers.filter((u) => u.online).length,
    [allUsers]
  );

  const exactMatchExists = useMemo(() => {
    if (!normalizedQuery) return false;
    if (currentUser && currentUser.username === normalizedQuery) return true;
    return allUsers.some((u) => u.username === normalizedQuery);
  }, [allUsers, currentUser, normalizedQuery]);

  const canDirectDial =
    Boolean(normalizedQuery) &&
    validateUsernameFormat(normalizedQuery) === null &&
    !exactMatchExists &&
    currentUser?.username !== normalizedQuery;

  const renderUserRow = (user: UserProfile, idx: number) => (
    <li
      key={user.username}
      style={{ borderTopColor: idx > 0 ? 'var(--app-border)' : undefined }}
      className={`flex items-center ${idx > 0 ? 'border-t' : ''}`}
    >
      <button
        type="button"
        onClick={() =>
          onStartChatWithUser({
            peerId: user.peerId,
            displayName: user.displayName || `@${user.username}`,
            username: user.username,
          })
        }
        className="flex min-h-[70px] min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] focus-visible:bg-black/[0.04] dark:hover:bg-white/[0.04] dark:focus-visible:bg-white/[0.04] focus-visible:outline-none"
      >
        <div className="relative shrink-0">
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-full border border-black/10 bg-gradient-to-br text-sm font-semibold text-white dark:border-white/10 ${getAvatarGradient(
              user.peerId
            )}`}
          >
            {getInitials(user.displayName || user.username)}
          </div>
          <span
            aria-label={user.online ? 'Online' : 'Offline'}
            style={{ borderColor: 'var(--app-surface)' }}
            className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 ${
              user.online ? 'bg-emerald-400' : 'bg-zinc-400 dark:bg-zinc-500'
            }`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[15px] font-medium text-[var(--app-text)]">
              {user.displayName || user.username}
            </span>
            <span
              className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                user.online
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-black/[0.06] text-[var(--app-text-muted)] dark:bg-white/[0.06]'
              }`}
            >
              {user.online ? (
                <>
                  <Wifi className="h-3 w-3" aria-hidden="true" />
                  Online
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  Offline
                </>
              )}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-[var(--app-text-muted)]">
            <span className="truncate font-mono">@{user.username}</span>
            {!user.online && (
              <span className="shrink-0 tabular-nums opacity-85">
                Seen {formatThreadTime(user.lastSeen)}
              </span>
            )}
          </div>
        </div>

        <span
          style={{
            backgroundColor: 'var(--app-surface-2)',
            borderColor: 'var(--app-border)',
          }}
          className="ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-violet-600 dark:text-violet-300"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
        </span>
      </button>
    </li>
  );

  return (
    <section className="mx-auto w-full max-w-2xl px-5 py-6 sm:px-8 lg:py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--app-text)]">
            Global Users
          </h1>
          <p className="mt-1 flex items-center gap-2 text-xs text-[var(--app-text-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              {totalOnlineCount} online
            </span>
            <span aria-hidden="true">·</span>
            <span>{allUsers.length} discovered</span>
          </p>
        </div>

        {!currentUser && (
          <button
            type="button"
            onClick={onOpenProfileModal}
            className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3.5 text-xs font-medium text-white hover:opacity-95"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Create Profile
          </button>
        )}
      </div>

      {/* Search Bar for both Online and Offline users */}
      <div className="relative mt-4">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--app-text-muted)]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search @username or name (finds offline users too)…"
          aria-label="Search users"
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
            color: 'var(--app-text)',
          }}
          className="h-12 w-full rounded-2xl border pl-10 pr-10 text-sm placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/20"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Direct Connect by Username across P2P */}
      {canDirectDial && (
        <div
          style={{
            backgroundColor: 'var(--app-bubble-me)',
            borderColor: 'var(--app-bubble-me-border)',
          }}
          className="mt-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[var(--app-text)]">
              Message{' '}
              <span className="font-mono text-violet-600 dark:text-violet-300">
                @{normalizedQuery}
              </span>
            </p>
            <p className="text-xs text-[var(--app-text-muted)]">
              Connect P2P or send offline messages &amp; photos directly
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onStartChatWithUser({
                peerId: usernameToPeerId(normalizedQuery),
                displayName: `@${normalizedQuery}`,
                username: normalizedQuery,
              });
            }}
            className="min-h-[40px] shrink-0 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3.5 text-xs font-semibold text-white hover:opacity-95 whitespace-nowrap"
          >
            Open chat
          </button>
        </div>
      )}

      {/* Online Users Section */}
      <div className="mt-6">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-300/90">
            Online Now ({onlineList.length})
          </h2>
        </div>

        {onlineList.length > 0 ? (
          <ul
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
            }}
            className="overflow-hidden rounded-2xl border"
          >
            {onlineList.map(renderUserRow)}
          </ul>
        ) : (
          <div
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
            }}
            className="rounded-2xl border px-4 py-6 text-center"
          >
            <Globe className="mx-auto h-6 w-6 text-[var(--app-text-muted)]" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-[var(--app-text)]">
              {trimmed ? 'No matching online users' : 'No other users online right now'}
            </p>
            <p className="mt-1 text-xs text-[var(--app-text-muted)]">
              Search any @username above to send offline messages &amp; photos, or scan a peer’s QR.
            </p>
          </div>
        )}
      </div>

      {/* Offline Users Section */}
      {offlineList.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--app-text-muted)]">
            Offline Users ({offlineList.length}) — Messages Queue Automatically
          </h2>
          <ul
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
            }}
            className="overflow-hidden rounded-2xl border"
          >
            {offlineList.map(renderUserRow)}
          </ul>
        </div>
      )}
    </section>
  );
}
