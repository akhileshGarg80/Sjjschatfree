import {
  Camera,
  Check,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SwitchCamera,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface CameraCaptureModalProps {
  onCapture: (file: File) => void | Promise<void>;
  onClose: () => void;
}

export function CameraCaptureModal({ onCapture, onClose }: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState<'starting' | 'live' | 'preview' | 'error'>('starting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  const stopStream = useCallback(() => {
    const active = streamRef.current;
    if (active) {
      for (const track of active.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setStatus('starting');
      setErrorMessage(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setStatus('error');
        setErrorMessage('Camera access requires a secure browser context (HTTPS or localhost).');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        setStatus('live');
      } catch (err) {
        stopStream();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage('Camera permission was denied. Allow camera access in browser settings to take photos directly.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('No camera was detected on this device.');
        } else {
          setErrorMessage('Could not start the camera right now. Please try again.');
        }
        setStatus('error');
      }
    },
    [stopStream]
  );

  useEffect(() => {
    void startCamera(facingMode);
    return () => {
      stopStream();
    };
  }, [facingMode, startCamera, stopStream]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const file = new File([blob], `camera-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        const nextUrl = URL.createObjectURL(blob);
        setCapturedFile(file);
        setPreviewUrl(nextUrl);
        stopStream();
        setStatus('preview');
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetake = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setCapturedFile(null);
    void startCamera(facingMode);
  };

  const handleSend = async () => {
    if (!capturedFile || sending) return;
    setSending(true);
    try {
      await onCapture(capturedFile);
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-capture-title"
      className="fixed inset-0 z-[90] flex flex-col bg-black text-white select-none"
    >
      {/* Full-Screen Live Viewfinder or Captured Photo Preview */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
        {status === 'preview' && previewUrl ? (
          <img
            src={previewUrl}
            alt="Captured preview"
            className="h-full w-full object-contain"
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`h-full w-full object-cover ${
              facingMode === 'user' ? '-scale-x-100' : ''
            } ${status === 'error' ? 'hidden' : ''}`}
          />
        )}

        {status === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/90 text-zinc-200">
            <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden="true" />
            <p className="text-sm font-medium">Opening camera…</p>
          </div>
        )}

        {status === 'error' && (
          <div className="flex max-w-sm flex-col items-center justify-center px-6 py-8 text-center text-zinc-100">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/15 text-rose-300">
              <Camera className="h-7 w-7" aria-hidden="true" />
            </div>
            <p className="mt-3.5 text-base font-semibold">Camera unavailable</p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={() => void startCamera(facingMode)}
              className="mt-5 flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-500"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          </div>
        )}

        {/* Top Floating Controls Overlay */}
        <div className="pt-safe pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-4 pb-8 pt-3 sm:px-6 sm:pt-4">
          <div className="pointer-events-auto mx-auto flex w-full max-w-3xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close camera"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-white/15 active:scale-95"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="min-w-0">
                <h2 id="camera-capture-title" className="font-display truncate text-sm font-semibold text-white sm:text-base">
                  Direct Camera
                </h2>
                <p className="flex items-center gap-1 truncate text-[11px] text-zinc-200/85">
                  <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden="true" />
                  Never auto-saved to gallery
                </p>
              </div>
            </div>

            {status !== 'preview' && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                }
                aria-label="Switch camera"
                title="Switch front/back camera"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-white/15 active:scale-95"
              >
                <SwitchCamera className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Bottom Floating Shutter / Preview Action Overlay */}
        <div className="pb-safe pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-4 pb-6 pt-10 sm:px-6 sm:pb-8">
          <div className="pointer-events-auto mx-auto flex w-full max-w-xl items-center justify-between gap-3">
            {status === 'preview' ? (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={sending}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-white/25 bg-black/60 px-4 text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/15 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Retake
                </button>
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={sending}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-4 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-95 disabled:opacity-55"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  )}
                  Send photo
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex min-h-[44px] min-w-[78px] shrink-0 items-center justify-center whitespace-nowrap rounded-2xl border border-white/20 bg-black/55 px-4 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-white/15"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleCaptureFrame}
                  disabled={status !== 'live'}
                  aria-label="Take photo"
                  className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full border-4 border-white/80 bg-white/15 p-1 shadow-2xl backdrop-blur-sm transition-transform active:scale-95 disabled:opacity-40"
                >
                  <span className="flex h-full w-full items-center justify-center rounded-full bg-white text-black">
                    <Camera className="h-6 w-6" aria-hidden="true" />
                  </span>
                </button>
                <div className="min-w-[78px] shrink-0 text-right text-xs font-medium text-zinc-200">
                  {facingMode === 'user' ? 'Front' : 'Back'}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
