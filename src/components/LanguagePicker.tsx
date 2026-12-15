import { Check, X } from 'lucide-react';
import { SUPPORTED_LANGUAGES, type LanguageOption } from '../utils/languages';

interface LanguagePickerProps {
  selectedCode: string | null;
  onSelect: (code: string) => void;
  onClose?: () => void;
  peerName?: string;
}

export function LanguagePicker({
  selectedCode,
  onSelect,
  onClose,
  peerName,
}: LanguagePickerProps) {
  const pick = (lang: LanguageOption) => {
    onSelect(lang.code);
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--app-surface)',
        borderColor: 'var(--app-border)',
        color: 'var(--app-text)',
      }}
      className="w-full max-w-md rounded-3xl border p-5 shadow-2xl sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight">
            Choose your language
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--app-text-muted)]">
            {peerName
              ? `Every message with ${peerName}—sent or received—will appear in this language.`
              : 'Every message you send or receive will appear in this language.'}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language selector"
            className="-mr-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Scrollable language list (no search input so mobile keyboard never pops up) */}
      <div className="mt-4 flex items-center justify-between text-xs text-[var(--app-text-muted)]">
        <span>Scroll to choose language</span>
        <span className="tabular-nums">{SUPPORTED_LANGUAGES.length} options</span>
      </div>

      <ul
        role="listbox"
        aria-label="Available languages"
        style={{
          backgroundColor: 'var(--app-bg)',
          borderColor: 'var(--app-border)',
        }}
        className="mt-2 max-h-72 overflow-y-auto overscroll-contain rounded-2xl border sm:max-h-80"
      >
        {SUPPORTED_LANGUAGES.map((lang, idx) => {
          const isSelected = selectedCode?.toLowerCase() === lang.code.toLowerCase();
          return (
            <li
              key={lang.code}
              role="option"
              aria-selected={isSelected}
              style={{ borderTopColor: idx > 0 ? 'var(--app-border)' : undefined }}
              className={idx > 0 ? 'border-t' : undefined}
            >
              <button
                type="button"
                onClick={() => pick(lang)}
                className={`flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-none ${
                  isSelected
                    ? 'bg-violet-500/15 text-violet-900 dark:bg-[#1F182B] dark:text-violet-100'
                    : 'text-[var(--app-text)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                <span className="min-w-0 truncate text-[15px] font-medium">
                  {lang.nativeName}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-[var(--app-text-muted)]">
                  <span>{lang.hint ?? lang.name}</span>
                  {isSelected && (
                    <Check
                      className="h-4 w-4 text-violet-600 dark:text-violet-300/85"
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
