import {
  Bell,
  BellOff,
  Camera,
  Download,
  Image as ImageIcon,
  Languages,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ChatThread, PeerConnectionState } from '../types';
import { getAvatarGradient, getInitials, isSelfChat } from '../utils/chatStorage';
import { getLanguageByCode } from '../utils/languages';
import { LanguagePicker } from './LanguagePicker';

interface ChatDetailsPanelProps {
  thread: ChatThread;
  myLanguage: string | null;
  connectionState: PeerConnectionState;
  autoSaveImages: boolean;
  notificationsOn: boolean;
  hideDeleteIcons?: boolean;
  onClose?: () => void;
  onReconnect: () => void;
  onToggleNotifications: () => void | Promise<void>;
  onToggleAutoSaveImages: (enabled: boolean) => void;
  onSelectLanguage: (code: string) => void;
  onOpenMedia: (messageId: string) => void;
  onClearMessages: (forBoth: boolean) => void;
}

export function ChatDetailsPanel({
  thread,
  myLanguage,
  connectionState,
  autoSaveImages,
  notificationsOn,
  hideDeleteIcons = false,
  onClose,
  onReconnect,
  onToggleNotifications,
  onToggleAutoSaveImages,
  onSelectLanguage,
  onOpenMedia,
  onClearMessages,
}: ChatDetailsPanelProps) {
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const isSelf = isSelfChat(thread.peerId);
  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting' || connectionState === 'idle';
  const myLangOption = getLanguageByCode(myLanguage);
  const peerLangOption = getLanguageByCode(thread.peerLang);

  const sharedImages = useMemo(
    () =>
      thread.messages
        .filter((m) => m.kind === 'image' && Boolean(m.imageUrl || m.imageThumb))
        .slice()
        .reverse(),
    [thread.messages]
  );

  const textMessageCount = useMemo(
    () => thread.messages.filter((m) => m.kind !== 'system').length,
    [thread.messages]
  );

  return (
    <aside
      aria-label="Chat details"
      style={{
        backgroundColor: 'var(--app-surface)',
        borderColor: 'var(--app-border)',
        color: 'var(--app-text)',
      }}
      className="flex h-full w-[292px] shrink-0 flex-col border-l xl:w-[320px]"
    >
      {/* Header */}
      <div
        style={{ borderColor: 'var(--app-border)' }}
        className="flex h-[64px] shrink-0 items-center justify-between gap-2 border-b px-4"
      >
        <span className="font-display text-sm font-semibold">Chat Details</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details panel"
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full border text-[var(--app-text-muted)] transition-colors hover:text-[var(--app-text)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Peer Identity Card */}
        <div
          style={{
            backgroundColor: 'var(--app-surface-2)',
            borderColor: 'var(--app-border)',
          }}
          className="flex flex-col items-center rounded-2xl border p-4 text-center"
        >
          <div className="relative">
            <div
              className={`flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-gradient-to-br text-lg font-semibold text-white shadow-sm ${getAvatarGradient(
                thread.peerId
              )}`}
            >
              {getInitials(thread.peerName)}
            </div>
            <span
              className={`absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-[var(--app-surface-2)] ${
                isConnected
                  ? 'bg-emerald-500'
                  : isConnecting
                  ? 'bg-amber-400'
                  : 'bg-zinc-400'
              }`}
            />
          </div>

          <h3 className="font-display mt-3 max-w-full truncate text-base font-semibold">
            {thread.peerName}
          </h3>
          {thread.peerUsername && (
            <p className="mt-0.5 max-w-full truncate text-xs text-[var(--app-text-muted)]">
              @{thread.peerUsername}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
            <span
              className={`rounded-full px-2.5 py-0.5 font-medium ${
                isSelf || isConnected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : isConnecting
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-zinc-500/15 text-[var(--app-text-muted)]'
              }`}
            >
              {isSelf
                ? 'Personal space · Saved locally'
                : isConnected
                  ? 'Connected P2P'
                  : isConnecting
                    ? 'Connecting…'
                    : 'Offline · Relay ready'}
            </span>
            {!isSelf && peerLangOption && (
              <span
                style={{ borderColor: 'var(--app-border)' }}
                className="rounded-full border px-2.5 py-0.5 text-[var(--app-text-muted)]"
              >
                {peerLangOption.nativeName}
              </span>
            )}
          </div>

          {!isSelf && !isConnected && (
            <button
              type="button"
              onClick={onReconnect}
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
              }}
              className="mt-3 flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors hover:border-violet-400/50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reconnect peer
            </button>
          )}
        </div>

        {/* Preferences */}
        {!isSelf && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--app-text-muted)]">
              Conversation controls
            </p>

            <button
              type="button"
              onClick={() => void onToggleNotifications()}
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs transition-colors hover:border-violet-400/40"
            >
              <span className="flex items-center gap-2.5 font-medium">
                {notificationsOn ? (
                  <Bell className="h-4 w-4 text-emerald-500" aria-hidden="true" />
                ) : (
                  <BellOff className="h-4 w-4 text-[var(--app-text-muted)]" aria-hidden="true" />
                )}
                Notifications
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  notificationsOn
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : 'bg-zinc-500/15 text-[var(--app-text-muted)]'
                }`}
              >
                {notificationsOn ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onToggleAutoSaveImages(!autoSaveImages)}
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs transition-colors hover:border-violet-400/40"
            >
              <span className="flex min-w-0 items-center gap-2.5 font-medium">
                <Download
                  className={`h-4 w-4 shrink-0 ${
                    autoSaveImages ? 'text-violet-500 dark:text-violet-300' : 'text-[var(--app-text-muted)]'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">Auto-save gallery photos</span>
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  autoSaveImages
                    ? 'bg-violet-500/20 text-violet-700 dark:text-violet-200'
                    : 'bg-zinc-500/15 text-[var(--app-text-muted)]'
                }`}
              >
                {autoSaveImages ? 'On' : 'Off'}
              </span>
            </button>

            <p className="flex items-start gap-1.5 px-1 text-[11px] leading-snug text-[var(--app-text-muted)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
              Direct Camera photos never auto-save to gallery even when enabled.
            </p>

            <button
              type="button"
              onClick={() => setShowLangPicker(true)}
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs transition-colors hover:border-violet-400/40"
            >
              <span className="flex items-center gap-2.5 font-medium">
                <Languages className="h-4 w-4 text-sky-500 dark:text-sky-400" aria-hidden="true" />
                Reading language
              </span>
              <span className="truncate text-[11px] font-medium text-[var(--app-text-muted)]">
                {myLangOption ? myLangOption.nativeName : 'Choose'}
              </span>
            </button>
          </div>
        )}

        {/* Shared Media */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--app-text-muted)]">
              Shared photos ({sharedImages.length})
            </p>
            <span className="text-[11px] text-[var(--app-text-muted)]">
              {textMessageCount} msgs
            </span>
          </div>

          {sharedImages.length === 0 ? (
            <div
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center"
            >
              <ImageIcon className="h-5 w-5 text-[var(--app-text-muted)]" aria-hidden="true" />
              <p className="mt-1.5 text-xs text-[var(--app-text-muted)]">
                Photos shared in this chat appear here
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {sharedImages.slice(0, 12).map((msg) => {
                const mine = msg.sender === 'me';
                const unviewedIncoming = !mine && !msg.viewedAt;
                const isCamera = msg.imageSource === 'camera';
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => onOpenMedia(msg.id)}
                    aria-label={isCamera ? 'Open direct camera photo' : 'Open gallery photo'}
                    style={{ borderColor: 'var(--app-border)' }}
                    className="group relative aspect-square overflow-hidden rounded-xl border bg-zinc-900"
                  >
                    <img
                      src={msg.imageUrl || msg.imageThumb}
                      alt={isCamera ? 'Camera photo' : 'Gallery photo'}
                      draggable={false}
                      className={`h-full w-full object-cover transition-transform group-hover:scale-105 ${
                        unviewedIncoming ? 'scale-110 blur-md brightness-75' : ''
                      }`}
                    />
                    {unviewedIncoming && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white">
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                    <span
                      title={isCamera ? 'Direct Camera' : 'Gallery Upload'}
                      className={`absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-md text-white backdrop-blur-sm ${
                        isCamera ? 'bg-violet-600/85' : 'bg-black/60'
                      }`}
                    >
                      {isCamera ? (
                        <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Clear Chat */}
        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="border-t pt-4"
        >
          {hideDeleteIcons ? (
            <div
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs text-[var(--app-text-muted)]"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
              <span>Delete protection is On · Chats cannot be cleared or deleted.</span>
            </div>
          ) : !confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear chat messages
            </button>
          ) : (
            <div className="space-y-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3">
              <p className="text-xs font-medium text-[var(--app-text)]">
                Clear messages in this conversation?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearMessages(false);
                    setConfirmClear(false);
                  }}
                  style={{ backgroundColor: 'var(--app-surface)' }}
                  className="min-h-[36px] flex-1 rounded-xl px-2.5 text-xs font-medium"
                >
                  For me
                </button>
                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearMessages(true);
                      setConfirmClear(false);
                    }}
                    className="min-h-[36px] flex-1 rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    For both
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="w-full py-1 text-center text-[11px] text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {showLangPicker && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setShowLangPicker(false)}
        >
          <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <LanguagePicker
              selectedCode={myLanguage}
              peerName={thread.peerName}
              onSelect={(code) => {
                onSelectLanguage(code);
                setShowLangPicker(false);
              }}
              onClose={() => setShowLangPicker(false)}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
