import {
  Bell,
  Bookmark,
  Camera,
  Download,
  Globe,
  Image as ImageIcon,
  Inbox,
  ListChecks,
  MessageSquare,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatThread, PeerConnectionState, UserProfile } from '../types';
import {
  formatThreadTime,
  getAvatarGradient,
  getInitials,
  isRequestThread,
  isSelfChat,
} from '../utils/chatStorage';

interface ChatHistoryViewProps {
  threads: ChatThread[];
  connectionStates: Record<string, PeerConnectionState>;
  isInstalled: boolean;
  currentUser: UserProfile | null;
  directory: Record<string, UserProfile>;
  compactSidebar?: boolean;
  selectedPeerId?: string | null;
  hideDeleteIcons?: boolean;
  onOpenChat: (peerId: string) => void;
  onDeleteThread: (peerId: string) => void;
  onClearAll: () => void;
  onRequestInstall: () => void;
  onOpenScanner: () => void;
  onOpenOnlineUsers: () => void;
  isThreadNotifOn?: (thread: ChatThread) => boolean;
}

export function ChatHistoryView({
  threads,
  connectionStates,
  isInstalled,
  currentUser,
  directory,
  compactSidebar = false,
  selectedPeerId = null,
  hideDeleteIcons = false,
  onOpenChat,
  onDeleteThread,
  onClearAll,
  onRequestInstall,
  onOpenScanner,
  onOpenOnlineUsers,
  isThreadNotifOn,
}: ChatHistoryViewProps) {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [listTab, setListTab] = useState<'chats' | 'requests'>('chats');

  useEffect(() => {
    if (hideDeleteIcons && confirmClearAll) {
      setConfirmClearAll(false);
    }
  }, [hideDeleteIcons, confirmClearAll]);

  const { mainThreads, requestThreads, mainUnread, requestUnread, hasPeerThreads } = useMemo(() => {
    const main: ChatThread[] = [];
    const reqs: ChatThread[] = [];
    let selfThread: ChatThread | null = null;
    let mUnread = 0;
    let rUnread = 0;
    let peerCount = 0;
    for (const t of threads) {
      if (isSelfChat(t.peerId)) {
        selfThread = t;
      } else {
        peerCount += 1;
        if (isRequestThread(t)) {
          reqs.push(t);
          rUnread += t.unread;
        } else {
          main.push(t);
          mUnread += t.unread;
        }
      }
    }
    if (selfThread) {
      main.unshift(selfThread);
    }
    return {
      mainThreads: main,
      requestThreads: reqs,
      mainUnread: mUnread,
      requestUnread: rUnread,
      hasPeerThreads: peerCount > 0,
    };
  }, [threads]);

  // Keep the active conversation visible when a request graduates to main Chats after user replies
  const prevSelectedRef = useRef<{ peerId: string | null; wasRequest: boolean }>({
    peerId: selectedPeerId,
    wasRequest: false,
  });

  useEffect(() => {
    const currentThread = selectedPeerId
      ? threads.find((t) => t.peerId === selectedPeerId)
      : undefined;
    const nowIsRequest = currentThread ? isRequestThread(currentThread) : false;
    const prev = prevSelectedRef.current;

    if (selectedPeerId && prev.peerId === selectedPeerId) {
      if (prev.wasRequest && !nowIsRequest && currentThread) {
        setListTab('chats');
      }
    } else if (selectedPeerId && currentThread) {
      setListTab(nowIsRequest ? 'requests' : 'chats');
    }

    prevSelectedRef.current = { peerId: selectedPeerId, wasRequest: nowIsRequest };
  }, [selectedPeerId, threads]);

  const activeSourceThreads = listTab === 'requests' ? requestThreads : mainThreads;

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeSourceThreads;
    return activeSourceThreads.filter((t) => {
      const last = t.messages[t.messages.length - 1];
      return (
        t.peerName.toLowerCase().includes(q) ||
        (t.peerUsername && t.peerUsername.toLowerCase().includes(q)) ||
        (last && last.text.toLowerCase().includes(q)) ||
        Boolean(last?.listItems?.some((it) => it.text.toLowerCase().includes(q)))
      );
    });
  }, [activeSourceThreads, searchQuery]);

  const renderLastPreview = (thread: ChatThread, isOnline: boolean) => {
    const last = thread.messages[thread.messages.length - 1];
    if (!last) {
      if (isSelfChat(thread.peerId)) {
        return (
          <span className="font-user-text truncate">
            Notes, lists & photos
          </span>
        );
      }
      return (
        <span className="font-user-text truncate">
          {isOnline ? 'Online · Tap to chat' : 'Offline · Messages queue for delivery'}
        </span>
      );
    }

    if (last.kind === 'system') {
      return <span className="truncate italic">{last.text}</span>;
    }

    if (last.kind === 'list') {
      const count = last.listItems?.length ?? 0;
      return (
        <>
          <ListChecks
            className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-300"
            aria-hidden="true"
          />
          <span className="font-user-text truncate">
            {last.sender === 'me' ? 'You: ' : ''}
            {last.listTitle || 'Checklist'} ({count})
          </span>
        </>
      );
    }

    if (last.kind === 'image') {
      const isCam = last.imageSource === 'camera';
      return (
        <>
          {isCam ? (
            <Camera
              className="h-3.5 w-3.5 shrink-0 text-violet-500 dark:text-violet-300"
              aria-hidden="true"
            />
          ) : (
            <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="font-user-text truncate">
            {last.sender === 'me' ? 'You: ' : ''}
            {isCam ? 'Camera photo' : 'Gallery photo'}
          </span>
        </>
      );
    }

    return (
      <span className="font-user-text truncate">
        {last.sender === 'me' ? 'You: ' : ''}
        {last.text}
      </span>
    );
  };

  if (compactSidebar) {
    return (
      <section
        aria-label="Conversations"
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-border)',
        }}
        className="flex h-full w-full flex-col border-r"
      >
        {/* Top Header */}
        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="flex h-[64px] shrink-0 items-center justify-between gap-2 border-b px-4"
        >
          <div className="min-w-0">
            <h2 className="font-display truncate text-base font-semibold text-[var(--app-text)]">
              {listTab === 'requests' ? 'Message requests' : 'Chats'}
            </h2>
            <p className="truncate text-[11px] text-[var(--app-text-muted)]">
              {listTab === 'requests'
                ? `${requestThreads.length} ${requestThreads.length === 1 ? 'request' : 'requests'}`
                : `${mainThreads.length} ${mainThreads.length === 1 ? 'conversation' : 'conversations'}`}
            </p>
          </div>
          {hideDeleteIcons ? (
            <span
              title="Delete protection is On"
              aria-label="Delete protection is On"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
          ) : (
            hasPeerThreads &&
            !confirmClearAll && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="min-h-[34px] shrink-0 rounded-lg px-2 text-xs font-medium text-[var(--app-text-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-500 whitespace-nowrap"
              >
                Clear all
              </button>
            )
          )}
        </div>

        {/* Chats / Requests Sub-tab Switcher + Search */}
        <div className="shrink-0 space-y-2.5 px-3 pt-3 pb-2">
          <div
            role="tablist"
            aria-label="Chat categories"
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="grid grid-cols-2 gap-1 rounded-xl border p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={listTab === 'chats'}
              onClick={() => setListTab('chats')}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${
                listTab === 'chats'
                  ? 'bg-violet-500/20 text-violet-800 shadow-xs dark:text-violet-100'
                  : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Chats</span>
              {mainUnread > 0 && (
                <span className="rounded-md bg-violet-600 px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-white">
                  {mainUnread}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={listTab === 'requests'}
              onClick={() => setListTab('requests')}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${
                listTab === 'requests'
                  ? 'bg-fuchsia-500/20 text-fuchsia-800 shadow-xs dark:text-fuchsia-100'
                  : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
              }`}
            >
              <Inbox className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Requests</span>
              {requestThreads.length > 0 && (
                <span
                  className={`rounded-md px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    requestUnread > 0
                      ? 'bg-fuchsia-600 text-white'
                      : 'bg-black/10 text-[var(--app-text)] dark:bg-white/15'
                  }`}
                >
                  {requestThreads.length}
                </span>
              )}
            </button>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--app-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={listTab === 'requests' ? 'Search requests…' : 'Search chats…'}
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="h-9 w-full rounded-xl border pl-8 pr-8 text-xs placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400/50"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {confirmClearAll && !hideDeleteIcons && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs">
              <span className="font-medium text-[var(--app-text)]">Delete all chats?</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="rounded-lg px-2 py-1 text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
                >
                  No
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClearAll(false);
                  }}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500"
                >
                  Yes
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable list */}
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {filteredThreads.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-12 text-center">
              {listTab === 'requests' ? (
                <>
                  <Inbox className="h-6 w-6 text-[var(--app-text-muted)]" aria-hidden="true" />
                  <p className="mt-2.5 text-xs font-medium text-[var(--app-text)]">
                    {requestThreads.length === 0 ? 'No message requests' : 'No matching requests'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--app-text-muted)]">
                    {requestThreads.length === 0
                      ? 'New incoming messages stay here until you send a reply.'
                      : 'Try another name or keyword.'}
                  </p>
                </>
              ) : (
                <>
                  <MessageSquare className="h-6 w-6 text-[var(--app-text-muted)]" aria-hidden="true" />
                  <p className="mt-2.5 text-xs font-medium text-[var(--app-text)]">
                    {mainThreads.length === 0 ? 'No conversations yet' : 'No matching chats'}
                  </p>
                  {mainThreads.length === 0 && requestThreads.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setListTab('requests')}
                      className="mt-3 flex min-h-[38px] items-center gap-1.5 rounded-xl bg-fuchsia-500/15 px-3.5 text-xs font-medium text-fuchsia-700 hover:bg-fuchsia-500/25 dark:text-fuchsia-200 whitespace-nowrap"
                    >
                      <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                      View {requestThreads.length}{' '}
                      {requestThreads.length === 1 ? 'request' : 'requests'}
                    </button>
                  ) : (
                    mainThreads.length === 0 && (
                      <button
                        type="button"
                        onClick={onOpenOnlineUsers}
                        className="mt-3 flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3.5 text-xs font-medium text-white whitespace-nowrap"
                      >
                        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                        Find contacts
                      </button>
                    )
                  )}
                </>
              )}
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredThreads.map((thread) => {
                const selfRow = isSelfChat(thread.peerId);
                const isSelected = selectedPeerId === thread.peerId;
                const isConnected = connectionStates[thread.peerId] === 'connected';
                const dirOnline = Boolean(
                  thread.peerUsername && directory[thread.peerUsername]?.online
                );
                const isOnline = selfRow || isConnected || dirOnline;

                return (
                  <li key={thread.peerId} className="group relative flex items-center">
                    <button
                      type="button"
                      onClick={() => onOpenChat(thread.peerId)}
                      style={
                        isSelected
                          ? {
                              backgroundColor: 'var(--app-bubble-me)',
                              borderColor: 'var(--app-bubble-me-border)',
                            }
                          : undefined
                      }
                      className={`flex min-h-[64px] min-w-0 flex-1 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'shadow-xs'
                          : 'border-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <div
                          className={`flex h-10 w-10 items-center justify-center rounded-full border border-black/10 bg-gradient-to-br text-xs font-semibold text-white dark:border-white/10 ${
                            selfRow
                              ? 'from-violet-600 via-fuchsia-600 to-amber-500'
                              : getAvatarGradient(thread.peerId)
                          }`}
                        >
                          {selfRow ? (
                            <Bookmark className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            getInitials(thread.peerName)
                          )}
                        </div>
                        <span
                          aria-label={selfRow ? 'Always saved' : isOnline ? 'Online' : 'Offline'}
                          style={{ borderColor: 'var(--app-surface)' }}
                          className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 ${
                            selfRow
                              ? 'bg-violet-400'
                              : isOnline
                                ? 'bg-emerald-400'
                                : 'bg-zinc-400 dark:bg-zinc-500'
                          }`}
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[13px] font-semibold text-[var(--app-text)]">
                              {thread.peerName}
                            </span>
                            {!selfRow && isThreadNotifOn?.(thread) && (
                              <Bell
                                className="h-3 w-3 shrink-0 text-emerald-500 dark:text-emerald-400"
                                aria-label="Notifications on"
                              />
                            )}
                          </div>
                          <span className="shrink-0 text-[10px] tabular-nums text-[var(--app-text-muted)]">
                            {thread.messages.length > 0 ? formatThreadTime(thread.updatedAt) : selfRow ? 'Pinned' : formatThreadTime(thread.updatedAt)}
                          </span>
                        </div>

                        {thread.peerUsername && (
                          <p className="truncate font-mono text-[10px] text-[var(--app-text-muted)]">
                            @{thread.peerUsername}
                          </p>
                        )}

                        <div className="mt-0.5 flex items-center gap-1 text-xs text-[var(--app-text-muted)]">
                          {renderLastPreview(thread, isOnline)}
                          {thread.unread > 0 && (
                            <span className="ml-auto shrink-0 rounded-full bg-fuchsia-500 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                              {thread.unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    {!hideDeleteIcons && !selfRow && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(thread.peerId);
                        }}
                        aria-label={`Delete chat with ${thread.peerName}`}
                        className="ml-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--app-text-muted)] opacity-0 transition-opacity hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-2xl px-5 py-6 sm:px-8 lg:py-10">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--app-text)]">
            Chats
          </h1>
          <p className="mt-1 text-xs text-[var(--app-text-muted)]">
            {currentUser
              ? `Signed in as @${currentUser.username} · Saved locally`
              : isInstalled
                ? 'Saved locally on this device'
                : 'Temporary session · Create a profile or install to save'}
          </p>
        </div>

        {hideDeleteIcons ? (
          <div className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete locked</span>
          </div>
        ) : (
          hasPeerThreads &&
          !confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="min-h-[44px] px-2 text-sm font-medium text-[var(--app-text-muted)] transition-colors hover:text-rose-500 dark:hover:text-rose-400 whitespace-nowrap"
            >
              Clear all
            </button>
          )
        )}
      </div>

      {/* Chats / Requests Tabs */}
      <div
        role="tablist"
        aria-label="Chat categories"
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-border)',
        }}
        className="mt-4 grid grid-cols-2 gap-1.5 rounded-2xl border p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={listTab === 'chats'}
          onClick={() => setListTab('chats')}
          className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors ${
            listTab === 'chats'
              ? 'bg-violet-500/20 text-violet-900 dark:text-violet-100'
              : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
          }`}
        >
          <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Chats</span>
          {mainUnread > 0 ? (
            <span className="rounded-md bg-violet-600 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">
              {mainUnread}
            </span>
          ) : (
            mainThreads.length > 0 && (
              <span className="text-xs tabular-nums text-[var(--app-text-muted)]">
                ({mainThreads.length})
              </span>
            )
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={listTab === 'requests'}
          onClick={() => setListTab('requests')}
          className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors ${
            listTab === 'requests'
              ? 'bg-fuchsia-500/20 text-fuchsia-900 dark:text-fuchsia-100'
              : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
          }`}
        >
          <Inbox className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Requests</span>
          {requestThreads.length > 0 && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                requestUnread > 0
                  ? 'bg-fuchsia-600 text-white'
                  : 'bg-black/10 text-[var(--app-text)] dark:bg-white/15'
              }`}
            >
              {requestThreads.length}
            </span>
          )}
        </button>
      </div>

      {activeSourceThreads.length > 3 && (
        <div className="relative mt-4">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--app-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              listTab === 'requests'
                ? 'Search requests by name or message…'
                : 'Search by name, @username, or message…'
            }
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
              color: 'var(--app-text)',
            }}
            className="h-10 w-full rounded-xl border pl-10 pr-9 text-sm placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400/50"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {confirmClearAll && !hideDeleteIcons && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm">
          <span className="font-medium text-[var(--app-text)]">
            Delete all chats from this device?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="min-h-[40px] rounded-lg px-3 font-medium text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setConfirmClearAll(false);
              }}
              className="min-h-[40px] rounded-lg bg-rose-600 px-3.5 font-medium text-white hover:bg-rose-500"
            >
              Delete all
            </button>
          </div>
        </div>
      )}

      {!isInstalled && !currentUser && (
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="mt-5 flex flex-col items-start justify-between gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--app-text)]">
              Install BlinkQR to keep chat history
            </p>
            <p className="mt-0.5 text-sm text-[var(--app-text-muted)]">
              In the browser without a profile, conversations stay only while this tab is open.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestInstall}
            style={{
              backgroundColor: 'var(--app-bubble-me)',
              borderColor: 'var(--app-bubble-me-border)',
            }}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-medium text-violet-900 transition-opacity hover:opacity-90 dark:text-violet-100 whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-violet-600 dark:text-violet-300/80" aria-hidden="true" />
            Install app
          </button>
        </div>
      )}

      {filteredThreads.length === 0 ? (
        <div className="mt-12 flex flex-col items-center text-center">
          <div
            style={{
              backgroundColor: 'var(--app-bubble-me)',
              borderColor: 'var(--app-bubble-me-border)',
            }}
            className="flex h-12 w-12 items-center justify-center rounded-2xl border text-violet-600 dark:text-violet-300/80"
          >
            {listTab === 'requests' ? (
              <Inbox className="h-5 w-5" aria-hidden="true" />
            ) : (
              <MessageSquare className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <p className="mt-4 text-base font-medium text-[var(--app-text)]">
            {listTab === 'requests'
              ? requestThreads.length === 0
                ? 'No message requests'
                : 'No matching requests'
              : mainThreads.length === 0
                ? 'No conversations yet'
                : 'No matching chats'}
          </p>
          <p className="mt-1 max-w-xs text-sm text-[var(--app-text-muted)]">
            {listTab === 'requests'
              ? requestThreads.length === 0
                ? 'Incoming messages from people you have not replied to yet stay here. Once you reply, the chat moves to Chats.'
                : 'Try searching with a different name or keyword.'
              : mainThreads.length === 0 && requestThreads.length > 0
                ? `You have ${requestThreads.length} incoming ${
                    requestThreads.length === 1 ? 'request' : 'requests'
                  }. Open a request and send a reply to move it to Chats.`
                : mainThreads.length === 0
                  ? 'Find anyone in Online Users (even if offline) or scan a QR code to start chatting.'
                  : 'Try searching with a different name or username.'}
          </p>
          {listTab === 'chats' && mainThreads.length === 0 && requestThreads.length > 0 && (
            <button
              type="button"
              onClick={() => setListTab('requests')}
              className="mt-5 flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-5 text-sm font-medium text-white transition-opacity hover:opacity-95 whitespace-nowrap"
            >
              <Inbox className="h-4 w-4" aria-hidden="true" />
              View {requestThreads.length}{' '}
              {requestThreads.length === 1 ? 'request' : 'requests'}
            </button>
          )}
          {listTab === 'chats' && mainThreads.length === 0 && requestThreads.length === 0 && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenOnlineUsers}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-5 text-sm font-medium text-white transition-opacity hover:opacity-95 whitespace-nowrap"
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                Find users
              </button>
              <button
                type="button"
                onClick={onOpenScanner}
                style={{
                  backgroundColor: 'var(--app-surface)',
                  borderColor: 'var(--app-border)',
                  color: 'var(--app-text)',
                }}
                className="min-h-[44px] rounded-xl border px-5 text-sm font-medium transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                Scan QR
              </button>
            </div>
          )}
        </div>
      ) : (
        <ul
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="mt-5 overflow-hidden rounded-2xl border"
        >
          {filteredThreads.map((thread, idx) => {
            const selfRow = isSelfChat(thread.peerId);
            const isConnected = connectionStates[thread.peerId] === 'connected';
            const dirOnline = Boolean(
              thread.peerUsername && directory[thread.peerUsername]?.online
            );
            const isOnline = selfRow || isConnected || dirOnline;
            return (
              <li
                key={thread.peerId}
                style={{
                  borderTopColor: idx > 0 ? 'var(--app-border)' : undefined,
                }}
                className={`flex items-center ${idx > 0 ? 'border-t' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => onOpenChat(thread.peerId)}
                  className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] focus-visible:bg-black/[0.04] dark:hover:bg-white/[0.04] dark:focus-visible:bg-white/[0.04] focus-visible:outline-none"
                >
                  <div className="relative shrink-0">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-full border border-black/10 bg-gradient-to-br text-sm font-semibold text-white dark:border-white/10 ${
                        selfRow
                          ? 'from-violet-600 via-fuchsia-600 to-amber-500'
                          : getAvatarGradient(thread.peerId)
                      }`}
                    >
                      {selfRow ? (
                        <Bookmark className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        getInitials(thread.peerName)
                      )}
                    </div>
                    <span
                      aria-label={selfRow ? 'Always saved' : isOnline ? 'Online' : 'Offline'}
                      style={{ borderColor: 'var(--app-surface)' }}
                      className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 ${
                        selfRow
                          ? 'bg-violet-400'
                          : isOnline
                            ? 'bg-emerald-400'
                            : 'bg-zinc-400 dark:bg-zinc-500'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-1.5">
                        <span className="truncate text-[15px] font-medium text-[var(--app-text)]">
                          {thread.peerName}
                        </span>
                        {!selfRow && isThreadNotifOn?.(thread) && (
                          <Bell
                            className="h-3.5 w-3.5 shrink-0 self-center text-emerald-500 dark:text-emerald-400"
                            aria-label="Notifications on"
                          />
                        )}
                        {thread.peerUsername && (
                          <span className="truncate font-mono text-[11px] text-[var(--app-text-muted)]">
                            @{thread.peerUsername}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-[var(--app-text-muted)]">
                        {thread.messages.length > 0 ? formatThreadTime(thread.updatedAt) : selfRow ? 'Pinned' : formatThreadTime(thread.updatedAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm text-[var(--app-text-muted)]">
                      {renderLastPreview(thread, isOnline)}
                      {thread.unread > 0 && (
                        <span className="ml-auto shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-xs font-semibold tabular-nums text-violet-700 dark:text-violet-300">
                          {thread.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                {!hideDeleteIcons && !selfRow && (
                  <button
                    type="button"
                    onClick={() => onDeleteThread(thread.peerId)}
                    aria-label={`Delete chat with ${thread.peerName}`}
                    className="mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-rose-500/15 hover:text-rose-500 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                  >
                    <Trash2 className="h-[17px] w-[17px]" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
