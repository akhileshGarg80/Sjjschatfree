import type { ImagePrivacySettings } from '../types';

const IMAGE_PRIVACY_KEY = 'blinkqr_image_privacy_v1';

export const DEFAULT_IMAGE_PRIVACY: ImagePrivacySettings = {
  allowDownload: true,
  viewDurationSec: 60, // Default 1 minute after recipient clicks to view
  protectScreenshot: true,
};

export function loadImagePrivacySettings(): ImagePrivacySettings {
  try {
    const raw = window.localStorage.getItem(IMAGE_PRIVACY_KEY);
    if (!raw) return DEFAULT_IMAGE_PRIVACY;
    const parsed = JSON.parse(raw) as Partial<ImagePrivacySettings>;
    const allowDownload =
      typeof parsed.allowDownload === 'boolean'
        ? parsed.allowDownload
        : DEFAULT_IMAGE_PRIVACY.allowDownload;
    const rawSec = typeof parsed.viewDurationSec === 'number' ? Math.round(parsed.viewDurationSec) : 60;
    const viewDurationSec = Number.isFinite(rawSec) && rawSec >= 0 ? Math.min(rawSec, 60 * 60 * 24 * 30) : 60;
    const protectScreenshot =
      typeof parsed.protectScreenshot === 'boolean'
        ? parsed.protectScreenshot
        : DEFAULT_IMAGE_PRIVACY.protectScreenshot;
    return { allowDownload, viewDurationSec, protectScreenshot };
  } catch {
    return DEFAULT_IMAGE_PRIVACY;
  }
}

export function saveImagePrivacySettings(settings: ImagePrivacySettings): void {
  try {
    window.localStorage.setItem(IMAGE_PRIVACY_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatDurationLabel(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  if (sec === 0) return 'No limit';
  if (sec < 60) return `${sec}s`;
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hrs > 0) {
    if (mins > 0) return `${hrs}h ${mins}m`;
    return `${hrs}h`;
  }
  if (remSec > 0) return `${mins}m ${remSec}s`;
  return `${mins}m`;
}

export function formatCountdownRemaining(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
