import { X } from 'lucide-react';

interface InstallGuideModalProps {
  isIOS: boolean;
  onClose: () => void;
}

export function InstallGuideModal({ isIOS, onClose }: InstallGuideModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-guide-title"
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-border)',
          color: 'var(--app-text)',
        }}
        className="w-full max-w-sm rounded-3xl border p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="install-guide-title" className="font-display text-lg font-semibold">
            Install BlinkQR
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 -mt-2 flex h-10 w-10 items-center justify-center rounded-xl text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-sm leading-relaxed text-[var(--app-text-muted)]">
          Install BlinkQR to scan codes right from the app and save your chat history locally on
          this device.
        </p>

        {isIOS ? (
          <ol className="mt-4 space-y-2.5 text-sm">
            <li>1. Tap the Share button in Safari’s bottom toolbar.</li>
            <li>2. Scroll down and choose Add to Home Screen.</li>
            <li>3. Tap Add, then open BlinkQR from your home screen.</li>
          </ol>
        ) : (
          <ol className="mt-4 space-y-2.5 text-sm">
            <li>1. Open this page in Chrome, Edge, or a supported browser menu.</li>
            <li>2. Choose Install app or Add to Home screen.</li>
            <li>3. Launch BlinkQR from your home screen to save chat history.</li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-6 min-h-[44px] w-full rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-4 text-sm font-medium text-white transition-opacity hover:opacity-95"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
