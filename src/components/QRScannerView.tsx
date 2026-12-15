import jsQR from 'jsqr';
import { ArrowRight, Camera, ImagePlus, RefreshCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { ParsedPeerTarget } from '../types';
import { parsePeerInput } from '../utils/chatStorage';

interface QRScannerViewProps {
  ownPeerId: string;
  onDetected: (target: ParsedPeerTarget) => void;
}

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

export function QRScannerView({ ownPeerId, onDetected }: QRScannerViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const handledRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [retryNonce, setRetryNonce] = useState(0);
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'denied' | 'unavailable'>('starting');
  const [manualValue, setManualValue] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const processRawCode = useCallback(
    (raw: string): boolean => {
      const parsed = parsePeerInput(raw);
      if (!parsed) {
        setFeedback('That QR code is not a BlinkQR chat link.');
        return false;
      }
      if (parsed.peerId === ownPeerId) {
        setFeedback('That is your own QR code. Scan someone else’s screen.');
        return false;
      }
      setFeedback(null);
      handledRef.current = true;
      onDetected(parsed);
      return true;
    },
    [ownPeerId, onDetected]
  );

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rafTimer: number | null = null;
    handledRef.current = false;

    const start = async () => {
      stopCamera();
      setCameraState('starting');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('unavailable');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 720 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (cancelled) return;
        setCameraState('active');

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;
        const detector = DetectorCtor ? new DetectorCtor({ formats: ['qr_code'] }) : null;

        const scanFrame = async () => {
          if (cancelled || handledRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0) {
            rafTimer = window.setTimeout(scanFrame, 150);
            return;
          }

          try {
            if (detector) {
              const results = await detector.detect(v);
              const raw = results[0]?.rawValue;
              if (raw && processRawCode(raw)) return;
            } else {
              const canvas = canvasRef.current;
              if (canvas) {
                const targetW = Math.min(v.videoWidth, 480);
                const scale = targetW / v.videoWidth;
                const targetH = Math.round(v.videoHeight * scale);
                if (canvas.width !== targetW) canvas.width = targetW;
                if (canvas.height !== targetH) canvas.height = targetH;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(v, 0, 0, targetW, targetH);
                  const imgData = ctx.getImageData(0, 0, targetW, targetH);
                  const decoded = jsQR(imgData.data, targetW, targetH, {
                    inversionAttempts: 'dontInvert',
                  });
                  if (decoded?.data && processRawCode(decoded.data)) return;
                }
              }
            }
          } catch {
            // Continue polling next frame on transient decode errors
          }

          rafTimer = window.setTimeout(scanFrame, 140);
        };

        rafTimer = window.setTimeout(scanFrame, 200);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraState('denied');
        } else {
          setCameraState('unavailable');
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      if (rafTimer) window.clearTimeout(rafTimer);
      stopCamera();
    };
  }, [facingMode, retryNonce, processRawCode, stopCamera]);

  const handleImagePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setFeedback('Could not read that image.');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(data.data, canvas.width, canvas.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!decoded?.data) {
          setFeedback('No QR code found in that image.');
          return;
        }
        processRawCode(decoded.data);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setFeedback('Could not open that image file.');
    };
    img.src = url;
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    processRawCode(manualValue);
  };

  return (
    <section className="relative mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-8 px-5 py-6 sm:px-8 lg:grid-cols-12 lg:gap-14 lg:py-14">
      {/* Camera Viewfinder */}
      <div className="relative flex flex-col items-center lg:col-span-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-6 rounded-full bg-gradient-to-tr from-sky-600/20 via-violet-500/20 to-emerald-500/20 blur-3xl"
        />
        <div className="relative aspect-square w-full max-w-[344px] rounded-[28px] bg-gradient-to-br from-sky-500 via-violet-500 to-emerald-400 p-[2px]">
          <div className="relative h-full w-full overflow-hidden rounded-[26px] bg-[#0B0B10]">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`h-full w-full object-cover transition-opacity duration-200 ${
                cameraState === 'active' ? 'opacity-100' : 'opacity-0'
              }`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {cameraState === 'active' && (
              <>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="relative h-56 w-56">
                    <span className="absolute left-0 top-0 h-8 w-8 rounded-tl-xl border-l-[3px] border-t-[3px] border-violet-400" />
                    <span className="absolute right-0 top-0 h-8 w-8 rounded-tr-xl border-r-[3px] border-t-[3px] border-fuchsia-400" />
                    <span className="absolute bottom-0 left-0 h-8 w-8 rounded-bl-xl border-b-[3px] border-l-[3px] border-emerald-400" />
                    <span className="absolute bottom-0 right-0 h-8 w-8 rounded-br-xl border-b-[3px] border-r-[3px] border-amber-300" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  aria-label="Switch camera"
                  className="absolute bottom-3.5 right-3.5 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <RefreshCcw className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </>
            )}

            {cameraState !== 'active' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-white">
                <Camera className="h-7 w-7 text-sky-400" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium">
                  {cameraState === 'starting' && 'Starting camera…'}
                  {cameraState === 'denied' && 'Camera access blocked'}
                  {cameraState === 'unavailable' && 'Camera not available'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  {cameraState === 'starting' && 'Point your lens at a BlinkQR code.'}
                  {cameraState === 'denied' &&
                    'Allow camera permission in your browser, or choose a QR photo below.'}
                  {cameraState === 'unavailable' &&
                    'Upload a QR screenshot or paste a chat link to connect.'}
                </p>
                {cameraState === 'denied' && (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="mt-4 min-h-[44px] rounded-xl bg-gradient-to-r from-sky-500 to-violet-500 px-4 text-xs font-medium text-white hover:opacity-95"
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {feedback && (
          <p role="alert" className="relative mt-3 max-w-[344px] text-center text-sm text-rose-400">
            {feedback}
          </p>
        )}
      </div>

      {/* Scan from Photo or Paste Link */}
      <div className="relative mx-auto flex w-full max-w-[344px] flex-col lg:col-span-6 lg:mx-0 lg:max-w-md">
        <h1 className="font-display hidden text-[clamp(2rem,3.4vw,2.75rem)] font-semibold leading-[1.1] tracking-tight text-[var(--app-text)] [text-wrap:balance] lg:block">
          Scan a{' '}
          <span className="bg-gradient-to-r from-sky-500 via-violet-500 to-emerald-500 bg-clip-text text-transparent dark:from-sky-400 dark:via-violet-400 dark:to-emerald-400">
            QR code.
          </span>
        </h1>
        <p className="text-center text-[15px] leading-relaxed text-[var(--app-text-muted)] lg:mt-4 lg:text-left">
          Point your camera at another person’s BlinkQR screen to jump straight into a private
          1-on-1 chat.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImagePick}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
            color: 'var(--app-text)',
          }}
          className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border px-5 text-sm font-medium transition-colors hover:border-sky-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap"
        >
          <ImagePlus className="h-[18px] w-[18px] text-sky-500 dark:text-sky-400" aria-hidden="true" />
          Scan from image
        </button>

        <form
          onSubmit={handleManualSubmit}
          style={{ borderColor: 'var(--app-border)' }}
          className="mt-5 border-t pt-5"
        >
          <label
            htmlFor="peer-link-input"
            className="block text-xs font-medium text-[var(--app-text-muted)]"
          >
            Or paste a link or 8-character code
          </label>
          <div className="mt-2 flex items-center gap-2">
            <input
              id="peer-link-input"
              type="text"
              value={manualValue}
              onChange={(e) => {
                setManualValue(e.target.value);
                if (feedback) setFeedback(null);
              }}
              placeholder="Paste link or XXXX-XXXX"
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="h-12 min-w-0 flex-1 rounded-xl border px-3.5 text-sm placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25"
            />
            <button
              type="submit"
              disabled={!manualValue.trim()}
              aria-label="Connect to chat"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-sky-500 to-violet-500 text-white transition-opacity hover:opacity-95 disabled:from-zinc-400/30 disabled:to-zinc-400/30 disabled:text-[var(--app-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
