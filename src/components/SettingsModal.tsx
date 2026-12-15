import { Bell, Clock, Download, EyeOff, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ImagePrivacySettings } from '../types';
import { formatDurationLabel } from '../utils/mediaPrivacy';
import {
  ensureWebPushSubscription,
  fetchServerPushConfig,
  getNotificationPermission,
  loadNotificationEnabled,
  toggleSystemNotifications,
  type NotifPermissionState,
} from '../utils/notifications';

interface SettingsModalProps {
  settings: ImagePrivacySettings;
  currentUsername?: string | null;
  hideDeleteIcons?: boolean;
  onToggleHideDelete?: () => void;
  onChange: (next: ImagePrivacySettings) => void;
  onClose: () => void;
}

const TIMER_PRESETS: Array<{ label: string; sec: number }> = [
  { label: 'No limit', sec: 0 },
  { label: '10 sec', sec: 10 },
  { label: '30 sec', sec: 30 },
  { label: '1 min', sec: 60 },
  { label: '5 min', sec: 300 },
  { label: '1 hr', sec: 3600 },
  { label: '24 hr', sec: 86400 },
];

type TimeUnit = 'sec' | 'min' | 'hr';

function decomposeDuration(seconds: number): { value: string; unit: TimeUnit } {
  if (seconds <= 0) return { value: '', unit: 'min' };
  if (seconds % 3600 === 0) return { value: String(seconds / 3600), unit: 'hr' };
  if (seconds % 60 === 0) return { value: String(seconds / 60), unit: 'min' };
  return { value: String(seconds), unit: 'sec' };
}

export function SettingsModal({
  settings,
  currentUsername,
  hideDeleteIcons = false,
  onToggleHideDelete,
  onChange,
  onClose,
}: SettingsModalProps) {
  const initial = decomposeDuration(settings.viewDurationSec);
  const [customValue, setCustomValue] = useState(initial.value);
  const [customUnit, setCustomUnit] = useState<TimeUnit>(initial.unit);
  const [notifPerm, setNotifPerm] = useState<NotifPermissionState>(() =>
    getNotificationPermission()
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() =>
    loadNotificationEnabled() && getNotificationPermission() === 'granted'
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);
  const [notifBusy, setNotifBusy] = useState(false);

  useEffect(() => {
    const next = decomposeDuration(settings.viewDurationSec);
    setCustomValue(next.value);
    setCustomUnit(next.unit);
  }, [settings.viewDurationSec]);

  useEffect(() => {
    let cancelled = false;
    void fetchServerPushConfig().then((cfg) => {
      if (cancelled) return;
      setServerConfigured(cfg.configured);
      if (cfg.configured && notifEnabled && notifPerm === 'granted') {
        void ensureWebPushSubscription(currentUsername).then((res) => {
          if (!cancelled) setPushSubscribed(res.subscribed);
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUsername, notifEnabled, notifPerm]);

  const handleToggleNotifications = async () => {
    if (notifBusy) return;
    setNotifBusy(true);
    try {
      const nextEnable = !(notifEnabled && notifPerm === 'granted');
      const res = await toggleSystemNotifications(nextEnable, currentUsername);
      setNotifPerm(res.permission);
      setNotifEnabled(res.enabled);
      setPushSubscribed(res.pushSubscribed);
      if (res.enabled) {
        setServerConfigured(res.serverConfigured);
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const applyCustomTimer = (rawVal: string, unit: TimeUnit) => {
    const cleaned = rawVal.replace(/[^0-9]/g, '');
    setCustomValue(cleaned);
    setCustomUnit(unit);
    if (!cleaned) {
      onChange({ ...settings, viewDurationSec: 0 });
      return;
    }
    const num = Math.max(1, Math.min(999, parseInt(cleaned, 10) || 1));
    const multiplier = unit === 'hr' ? 3600 : unit === 'min' ? 60 : 1;
    const total = Math.min(num * multiplier, 60 * 60 * 24 * 30);
    onChange({ ...settings, viewDurationSec: total });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-border)',
          color: 'var(--app-text)',
        }}
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header with standalone Close button */}
        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="flex shrink-0 items-center justify-between gap-3 border-b px-6 py-4"
        >
          <div className="min-w-0">
            <h2 id="settings-modal-title" className="font-display truncate text-lg font-semibold">
              Settings
            </h2>
            <p className="truncate text-xs text-[var(--app-text-muted)]">
              Notifications &amp; sent photo privacy
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[var(--app-text-muted)] transition-colors hover:text-[var(--app-text)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-6">
          {/* 0. System / Notification Tray Alerts Toggle */}
          {notifPerm !== 'unsupported' && (
            <div
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="rounded-2xl border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    <Bell className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Notification tray alerts</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                      {notifPerm === 'denied'
                        ? 'Blocked in browser settings — allow notifications for this site to receive alerts.'
                        : notifEnabled
                          ? pushSubscribed
                            ? 'Web Push active — open any chat’s ⋮ menu and turn Notifications On for important contacts.'
                            : serverConfigured === false
                              ? 'Active while open or minimized. Open any chat’s ⋮ menu to choose who can notify you.'
                              : 'On — open any chat’s ⋮ menu and turn Notifications On only for contacts you want alerts from.'
                          : 'Allow notifications, then open any important chat’s ⋮ menu to turn alerts On for that person.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  disabled={notifBusy}
                  aria-checked={notifEnabled && notifPerm === 'granted'}
                  aria-label="Enable notification tray alerts"
                  onClick={() => void handleToggleNotifications()}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                    notifEnabled && notifPerm === 'granted'
                      ? 'bg-emerald-500'
                      : 'bg-zinc-400/50 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      notifEnabled && notifPerm === 'granted' ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* 0b. Delete Protection / Hide All Delete Icons */}
          {onToggleHideDelete && (
            <div
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="rounded-2xl border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Hide delete icons (Lock)</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                      {hideDeleteIcons
                        ? 'On — Chats, messages, and your account cannot be deleted anywhere by mistake.'
                        : 'Off — Turn On to hide all chat, message, and account delete buttons.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={hideDeleteIcons}
                  aria-label="Hide all delete icons"
                  onClick={onToggleHideDelete}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                    hideDeleteIcons
                      ? 'bg-emerald-500'
                      : 'bg-zinc-400/50 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      hideDeleteIcons ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* 1. Allow Gallery Save / Download Toggle */}
          <div
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="rounded-2xl border p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
                  <Download className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Allow gallery save</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                    {settings.allowDownload
                      ? 'Recipients can save gallery uploads (direct camera photos never auto-save).'
                      : 'View-only inside BlinkQR — Save & download buttons are blocked everywhere.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.allowDownload}
                aria-label="Allow recipients to save sent photos"
                onClick={() =>
                  onChange({ ...settings, allowDownload: !settings.allowDownload })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                  settings.allowDownload
                    ? 'bg-emerald-500'
                    : 'bg-zinc-400/50 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    settings.allowDownload ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* 2. Auto-Delete Timer After Recipient Clicks */}
          <div
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="rounded-2xl border p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Auto-delete after viewing</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                    Timer starts when the recipient taps your blurred photo. Current:{' '}
                    <span className="font-semibold text-[var(--app-text)]">
                      {formatDurationLabel(settings.viewDurationSec)}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* Quick Duration Presets */}
            <div className="mt-3.5 flex flex-wrap gap-2">
              {TIMER_PRESETS.map((preset) => {
                const active = settings.viewDurationSec === preset.sec;
                return (
                  <button
                    key={preset.sec}
                    type="button"
                    onClick={() => onChange({ ...settings, viewDurationSec: preset.sec })}
                    style={{
                      backgroundColor: active ? undefined : 'var(--app-surface)',
                      borderColor: active ? 'rgb(139 92 246 / 0.7)' : 'var(--app-border)',
                    }}
                    className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-violet-600 text-white'
                        : 'text-[var(--app-text)] hover:border-violet-400/50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Custom Seconds / Minutes / Hours Input */}
            <div className="mt-3.5">
              <label
                htmlFor="custom-photo-timer"
                className="block text-[11px] font-medium text-[var(--app-text-muted)]"
              >
                Custom time (seconds, minutes, or hours)
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="custom-photo-timer"
                  type="text"
                  inputMode="numeric"
                  value={customValue}
                  onChange={(e) => applyCustomTimer(e.target.value, customUnit)}
                  placeholder="e.g. 45"
                  style={{
                    backgroundColor: 'var(--app-surface)',
                    borderColor: 'var(--app-border)',
                    color: 'var(--app-text)',
                  }}
                  className="h-11 w-24 rounded-xl border px-3 text-sm font-medium tabular-nums outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/20"
                />
                <div
                  style={{
                    backgroundColor: 'var(--app-surface)',
                    borderColor: 'var(--app-border)',
                  }}
                  className="grid flex-1 grid-cols-3 gap-1 rounded-xl border p-1"
                >
                  {(
                    [
                      { id: 'sec', label: 'Sec' },
                      { id: 'min', label: 'Min' },
                      { id: 'hr', label: 'Hour' },
                    ] as const
                  ).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => applyCustomTimer(customValue || '1', u.id)}
                      className={`min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                        customUnit === u.id && settings.viewDurationSec > 0
                          ? 'bg-violet-600 text-white'
                          : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
                      }`}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 3. Screenshot & Capture Shield */}
          <div
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="rounded-2xl border p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-300">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Screenshot &amp; capture shield</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                    Hides photos on app-switch or capture keys, blocks save/print menus, and stamps a viewer watermark.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.protectScreenshot}
                aria-label="Enable screenshot protection shield"
                onClick={() =>
                  onChange({ ...settings, protectScreenshot: !settings.protectScreenshot })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                  settings.protectScreenshot
                    ? 'bg-emerald-500'
                    : 'bg-zinc-400/50 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    settings.protectScreenshot ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* 4. Tap-to-Reveal Blur Default Info */}
          <div
            style={{
              backgroundColor: 'var(--app-surface-2)',
              borderColor: 'var(--app-border)',
            }}
            className="flex items-start gap-3 rounded-2xl border p-4"
          >
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">Always blurred until tapped</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--app-text-muted)]">
                Incoming photos stay blurred in chat and only reveal when the recipient clicks them.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
