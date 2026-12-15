import { Check, Copy, Download, Mic, Pencil, RefreshCw, ScanLine, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import type { NodeStatus } from '../types';
import { buildShareUrl, formatShortCode } from '../utils/chatStorage';

interface MyQRViewProps {
  peerId: string;
  displayName: string;
  username?: string | null;
  nodeStatus: NodeStatus;
  onChangeDisplayName: (name: string) => void;
  onRegenerate: () => void;
  onRetryNode: () => void;
  onOpenScanner: () => void;
  onOpenSplitVoice: () => void;
}

export function MyQRView({
  peerId,
  displayName,
  username,
  nodeStatus,
  onChangeDisplayName,
  onRegenerate,
  onRetryNode,
  onOpenScanner,
  onOpenSplitVoice,
}: MyQRViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(displayName);
  const [confirmReset, setConfirmReset] = useState(false);

  const shareUrl = buildShareUrl(peerId, displayName, username);
  const shortCode = formatShortCode(peerId);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    setDraftName(displayName);
  }, [displayName]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    QRCode.toCanvas(canvas, shareUrl, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#111113',
        light: '#FFFFFF',
      },
    })
      .then(() => {
        canvas.style.width = '';
        canvas.style.height = '';
      })
      .catch(() => {
        // Ignore render cancellation
      });
  }, [shareUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleShare = async () => {
    if (!canShare) {
      await handleCopy();
      return;
    }
    try {
      await navigator.share({
        title: displayName ? `Chat with ${displayName} on BlinkQR` : 'Chat on BlinkQR',
        text: 'Open this link to start a direct peer-to-peer chat.',
        url: shareUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleDownloadQR = () => {
    const src = canvasRef.current;
    if (!src) return;
    const out = document.createElement('canvas');
    const pad = 40;
    const footerH = 72;
    out.width = src.width + pad * 2;
    out.height = src.height + pad * 2 + footerH;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, pad, pad);

    ctx.fillStyle = '#111113';
    ctx.font = '600 18px "Bricolage Grotesque", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(displayName.trim() || 'BlinkQR', out.width / 2, src.height + pad + 28);

    ctx.fillStyle = '#52525B';
    ctx.font = '400 13px "JetBrains Mono", monospace';
    ctx.fillText(shortCode, out.width / 2, src.height + pad + 52);

    const link = document.createElement('a');
    link.download = `blinkqr-${shortCode.toLowerCase()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  };

  const saveName = () => {
    onChangeDisplayName(draftName.trim());
    setEditingName(false);
  };

  const statusText =
    nodeStatus === 'ready'
      ? 'Ready to receive chats'
      : nodeStatus === 'initializing'
        ? 'Connecting to peer network…'
        : nodeStatus === 'offline'
          ? 'Offline — reconnect to receive chats'
          : 'Network unavailable';

  return (
    <section className="relative mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-3 px-4 py-2 sm:px-8 lg:grid-cols-12 lg:gap-14 lg:py-12">
      {/* Primary Focal Anchor: Prismatic-Framed Scannable QR Card */}
      <div className="relative flex flex-col items-center lg:col-span-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-4 rounded-full bg-gradient-to-tr from-violet-600/20 via-fuchsia-500/15 to-amber-400/15 blur-3xl"
        />
        <div className="relative w-full max-w-[344px] rounded-[24px] bg-gradient-to-br from-violet-500 via-fuchsia-500 to-amber-400 p-[1.5px] lg:rounded-[28px] lg:p-[2px]">
          <div
            style={{ backgroundColor: 'var(--app-surface)' }}
            className="rounded-[22.5px] px-4 py-3 sm:px-5 sm:py-4 lg:rounded-[26px] lg:p-6"
          >
            <div className="mx-auto flex w-fit items-center justify-center rounded-xl border border-black/5 bg-white p-1.5 shadow-sm lg:rounded-2xl lg:p-2.5">
              <canvas
                ref={canvasRef}
                aria-label={`Your chat QR code ${shortCode}`}
                className="h-[172px] w-[172px] rounded-lg sm:h-[204px] sm:w-[204px] lg:h-[244px] lg:w-[244px]"
              />
            </div>

            <div
              style={{ borderColor: 'var(--app-border)' }}
              className="mt-2.5 border-t pt-2 text-center lg:mt-4 lg:pt-3.5"
            >
              {editingName ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveName();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    maxLength={28}
                    placeholder="Your display name"
                    autoFocus
                    style={{
                      backgroundColor: 'var(--app-surface-2)',
                      borderColor: 'var(--app-border)',
                      color: 'var(--app-text)',
                    }}
                    className="h-10 min-w-0 flex-1 rounded-xl border px-3 text-sm placeholder:text-[var(--app-text-muted)] outline-none focus:border-fuchsia-400 focus:ring-2 focus:ring-fuchsia-500/25"
                  />
                  <button
                    type="submit"
                    className="h-10 shrink-0 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3.5 text-sm font-medium text-white transition-opacity hover:opacity-90 whitespace-nowrap"
                  >
                    Save
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  className="inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-[var(--app-text)] transition-colors hover:bg-black/5 dark:hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400 lg:min-h-[40px] lg:text-base"
                >
                  <span className="truncate">{displayName.trim() || 'Add your name'}</span>
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-fuchsia-500 dark:text-fuchsia-400" aria-hidden="true" />
                </button>
              )}

              <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-[var(--app-text-muted)] lg:mt-0.5 lg:text-xs">
                <span className="font-mono font-medium tabular-nums tracking-wide text-amber-600 dark:text-amber-300">
                  {shortCode}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    nodeStatus === 'error' || nodeStatus === 'offline'
                      ? 'text-amber-600 dark:text-amber-400'
                      : nodeStatus === 'ready'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--app-text-muted)]'
                  }
                >
                  {statusText}
                </span>
                {nodeStatus === 'error' && (
                  <button
                    type="button"
                    onClick={onRetryNode}
                    className="font-medium text-sky-600 underline underline-offset-2 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300"
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Vivid Heading & Direct Actions */}
      <div className="relative mx-auto flex w-full max-w-[344px] flex-col lg:col-span-6 lg:mx-0 lg:max-w-md">
        <h1 className="font-display hidden text-[clamp(2rem,3.4vw,2.75rem)] font-semibold leading-[1.1] tracking-tight text-[var(--app-text)] [text-wrap:balance] lg:block">
          Scan once,{' '}
          <span className="bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400 bg-clip-text text-transparent dark:from-violet-400 dark:via-fuchsia-400 dark:to-amber-300">
            chat directly.
          </span>
        </h1>
        <p className="text-center text-xs leading-snug text-[var(--app-text-muted)] lg:mt-4 lg:text-left lg:text-[15px] lg:leading-relaxed">
          Scan with Google Lens, phone camera, or BlinkQR to open a direct private chat.
        </p>

        {/* Primary Action */}
        <button
          type="button"
          onClick={onOpenScanner}
          className="mt-2.5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-5 text-sm font-semibold text-white transition-opacity hover:opacity-95 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400 whitespace-nowrap lg:mt-6 lg:h-12 lg:rounded-2xl"
        >
          <ScanLine className="h-[18px] w-[18px]" aria-hidden="true" />
          Scan someone’s QR
        </button>

        {/* Same-Phone Split Voice Action */}
        <button
          type="button"
          onClick={onOpenSplitVoice}
          className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-5 text-sm font-medium text-emerald-800 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/15 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 dark:border-emerald-400/35 dark:bg-[#0F1516] dark:text-emerald-100 dark:hover:bg-[#131D1F] whitespace-nowrap lg:mt-2.5 lg:h-12 lg:rounded-2xl"
        >
          <Mic className="h-[18px] w-[18px] text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          Same-phone voice
        </button>

        {/* Secondary Utility Row */}
        <div className="mt-2 grid grid-cols-3 gap-2 lg:mt-3">
          <button
            type="button"
            onClick={canShare ? handleShare : handleCopy}
            style={{
              backgroundColor: 'var(--app-surface)',
              borderColor: 'var(--app-border)',
              color: 'var(--app-text)',
            }}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors hover:border-sky-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-500 dark:text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : canShare ? (
              <>
                <Share2 className="h-4 w-4 text-sky-500 dark:text-sky-400" aria-hidden="true" />
                Share
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-sky-500 dark:text-sky-400" aria-hidden="true" />
                Copy
              </>
            )}
          </button>

          {canShare ? (
            <button
              type="button"
              onClick={handleCopy}
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors hover:border-violet-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-500 dark:text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-violet-500 dark:text-violet-400" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDownloadQR}
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors hover:border-emerald-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 whitespace-nowrap"
            >
              <Download className="h-4 w-4 text-emerald-500 dark:text-emerald-400" aria-hidden="true" />
              Save
            </button>
          )}

          {!username && (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors hover:border-amber-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4 text-amber-500 dark:text-amber-400" aria-hidden="true" />
              New QR
            </button>
          )}
        </div>

        {confirmReset && (
          <div
            style={{ borderColor: 'var(--app-border)' }}
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-sm"
          >
            <span className="text-[var(--app-text)]">Replace your current QR code?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[38px] rounded-lg px-3 font-medium text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onRegenerate();
                  setConfirmReset(false);
                }}
                className="min-h-[38px] rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-3.5 font-medium text-white hover:opacity-95"
              >
                Generate new
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
