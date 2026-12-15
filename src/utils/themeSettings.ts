import type { AppearanceSettings, BgPresetId, FontPresetId, ThemeMode } from '../types';

const APPEARANCE_KEY = 'blinkqr_appearance_v1';

export interface BgPresetOption {
  id: BgPresetId;
  label: string;
  darkSwatch: string;
  lightSwatch: string;
  accentRing: string;
}

export interface FontPresetOption {
  id: FontPresetId;
  label: string;
  sample: string;
  fontFamily: string;
}

export const BG_PRESETS: BgPresetOption[] = [
  {
    id: 'obsidian',
    label: 'Default',
    darkSwatch: '#07070A',
    lightSwatch: '#F7F8FA',
    accentRing: '#8B5CF6',
  },
  {
    id: 'twilight',
    label: 'Indigo',
    darkSwatch: '#0D0B1C',
    lightSwatch: '#EEF0FF',
    accentRing: '#A855F7',
  },
  {
    id: 'ocean',
    label: 'Ocean',
    darkSwatch: '#07111C',
    lightSwatch: '#EAF4FF',
    accentRing: '#38BDF8',
  },
  {
    id: 'emerald',
    label: 'Forest',
    darkSwatch: '#07130F',
    lightSwatch: '#EBF8F2',
    accentRing: '#34D399',
  },
  {
    id: 'rose',
    label: 'Plum',
    darkSwatch: '#160A12',
    lightSwatch: '#FDF0F5',
    accentRing: '#F472B6',
  },
  {
    id: 'amber',
    label: 'Sand',
    darkSwatch: '#141009',
    lightSwatch: '#FAF4E8',
    accentRing: '#FBBF24',
  },
];

export const FONT_PRESETS: FontPresetOption[] = [
  {
    id: 'sans',
    label: 'Modern',
    sample: 'Hello!',
    fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'cursive',
    label: 'Cursive',
    sample: 'Hello!',
    fontFamily: '"Dancing Script", "Brush Script MT", cursive',
  },
  {
    id: 'handwritten',
    label: 'Handwritten',
    sample: 'Hello!',
    fontFamily: '"Caveat", cursive',
  },
  {
    id: 'serif',
    label: 'Classic',
    sample: 'Hello!',
    fontFamily: '"Playfair Display", Georgia, serif',
  },
  {
    id: 'rounded',
    label: 'Smooth',
    sample: 'Hello!',
    fontFamily: '"Outfit", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'mono',
    label: 'Typewriter',
    sample: 'Hello!',
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
  },
];

const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'dark',
  bgPreset: 'obsidian',
  fontPreset: 'sans',
};

export function loadAppearanceSettings(): AppearanceSettings {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    const theme: ThemeMode = parsed.theme === 'light' ? 'light' : 'dark';
    const bgPreset: BgPresetId = BG_PRESETS.some((p) => p.id === parsed.bgPreset)
      ? (parsed.bgPreset as BgPresetId)
      : 'obsidian';
    const fontPreset: FontPresetId = FONT_PRESETS.some((f) => f.id === parsed.fontPreset)
      ? (parsed.fontPreset as FontPresetId)
      : 'sans';
    return { theme, bgPreset, fontPreset };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearanceSettings(settings: AppearanceSettings): void {
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function applyAppearanceToDocument(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (settings.theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.dataset.theme = settings.theme;
  root.dataset.bg = settings.bgPreset;
  root.dataset.font = settings.fontPreset;

  const fontOption = FONT_PRESETS.find((f) => f.id === settings.fontPreset) ?? FONT_PRESETS[0];
  root.style.setProperty('--app-font-body', fontOption.fontFamily);

  const bgOption = BG_PRESETS.find((b) => b.id === settings.bgPreset) ?? BG_PRESETS[0];
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute(
      'content',
      settings.theme === 'dark' ? bgOption.darkSwatch : bgOption.lightSwatch
    );
  }
}
