import {
  Download,
  Globe,
  Home,
  MessageSquare,
  Mic,
  QrCode,
  ScanLine,
  Settings,
  User,
} from 'lucide-react';
import type { AppTab, UserProfile } from '../types';
import { getAvatarGradient, getInitials } from '../utils/chatStorage';

interface DesktopSidebarProps {
  activeTab: AppTab;
  splitVoiceOpen: boolean;
  currentUser: UserProfile | null;
  totalUnread: number;
  onlineCount: number;
  isOnline: boolean;
  isInstalled: boolean;
  isInstallable: boolean;
  onSelectTab: (tab: AppTab) => void;
  onOpenSplitVoice: () => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  onInstallClick: () => void;
}

export function DesktopSidebar({
  activeTab,
  splitVoiceOpen,
  currentUser,
  totalUnread,
  onlineCount,
  isOnline,
  isInstalled,
  isInstallable,
  onSelectTab,
  onOpenSplitVoice,
  onOpenSettings,
  onOpenProfile,
  onInstallClick,
}: DesktopSidebarProps) {
  const navItems: Array<{
    id: string;
    label: string;
    icon: typeof Home;
    active: boolean;
    badge?: number;
    onClick: () => void;
  }> = [
    {
      id: 'home',
      label: 'Home & My QR',
      icon: Home,
      active: !splitVoiceOpen && activeTab === 'qr',
      onClick: () => onSelectTab('qr'),
    },
    {
      id: 'chats',
      label: 'Chats',
      icon: MessageSquare,
      active: !splitVoiceOpen && activeTab === 'chats',
      badge: totalUnread > 0 ? totalUnread : undefined,
      onClick: () => onSelectTab('chats'),
    },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: Globe,
      active: !splitVoiceOpen && activeTab === 'online',
      badge: onlineCount > 0 ? onlineCount : undefined,
      onClick: () => onSelectTab('online'),
    },
    {
      id: 'scan',
      label: 'Scan QR',
      icon: ScanLine,
      active: !splitVoiceOpen && activeTab === 'scan',
      onClick: () => onSelectTab('scan'),
    },
    {
      id: 'voice',
      label: 'Self Voice',
      icon: Mic,
      active: splitVoiceOpen,
      onClick: onOpenSplitVoice,
    },
  ];

  return (
    <aside
      aria-label="Primary navigation"
      style={{
        backgroundColor: 'var(--app-header)',
        borderColor: 'var(--app-border)',
      }}
      className="flex h-full w-[228px] shrink-0 flex-col border-r backdrop-blur-xl"
    >
      {/* Brand header */}
      <div
        style={{ borderColor: 'var(--app-border)' }}
        className="flex h-[64px] shrink-0 items-center gap-2.5 border-b px-4"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-fuchsia-500 to-rose-500 text-white shadow-sm">
          <QrCode className="h-4.5 w-4.5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="font-display truncate text-sm font-semibold leading-tight text-[var(--app-text)]">
            BlinkQR
          </p>
          <p className="flex items-center gap-1.5 text-[11px] text-[var(--app-text-muted)]">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isOnline ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {isOnline ? 'Online · P2P' : 'Offline mode'}
          </p>
        </div>
      </div>

      {/* Main vertical links */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              style={
                item.active
                  ? {
                      backgroundColor: 'var(--app-bubble-me)',
                      borderColor: 'var(--app-bubble-me-border)',
                      color: 'var(--app-text)',
                    }
                  : undefined
              }
              className={`flex min-h-[42px] w-full items-center justify-between gap-2.5 rounded-xl border px-3 text-left text-[13px] font-medium transition-colors ${
                item.active
                  ? 'shadow-xs'
                  : 'border-transparent text-[var(--app-text-muted)] hover:bg-[var(--app-surface-2)] hover:text-[var(--app-text)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    item.active ? 'text-violet-500 dark:text-violet-300' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate whitespace-nowrap">{item.label}</span>
              </span>

              {typeof item.badge === 'number' && (
                <span
                  className={`flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold ${
                    item.id === 'chats'
                      ? 'bg-fuchsia-500 text-white'
                      : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
            </button>
          );
        })}

        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="my-2 border-t pt-2"
        >
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-transparent px-3 text-left text-[13px] font-medium text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-surface-2)] hover:text-[var(--app-text)]"
          >
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate whitespace-nowrap">Settings</span>
          </button>

          {!isInstalled && (
            <button
              type="button"
              onClick={onInstallClick}
              className="mt-1 flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-violet-500/25 bg-violet-500/10 px-3 text-left text-[13px] font-medium text-violet-700 transition-colors hover:bg-violet-500/15 dark:text-violet-200"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate whitespace-nowrap">
                {isInstallable ? 'Install App' : 'Install Guide'}
              </span>
            </button>
          )}
        </div>
      </nav>

      {/* Bottom Profile Card */}
      <div
        style={{ borderColor: 'var(--app-border)' }}
        className="shrink-0 border-t p-3"
      >
        <button
          type="button"
          onClick={onOpenProfile}
          style={{
            backgroundColor: 'var(--app-surface-2)',
            borderColor: 'var(--app-border)',
          }}
          className="flex min-h-[52px] w-full items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition-colors hover:border-violet-400/50"
        >
          {currentUser ? (
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(
                currentUser.peerId
              )}`}
            >
              {getInitials(currentUser.displayName)}
            </div>
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-violet-500/25 bg-violet-500/15 text-violet-500 dark:text-violet-300">
              <User className="h-4 w-4" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[var(--app-text)]">
              {currentUser ? currentUser.displayName : 'Sign in / Profile'}
            </p>
            <p className="truncate text-[11px] text-[var(--app-text-muted)]">
              {currentUser ? `@${currentUser.username}` : 'Create unique handle'}
            </p>
          </div>
        </button>
      </div>
    </aside>
  );
}
