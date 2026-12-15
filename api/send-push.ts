import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendNotification, setVapidDetails } from 'web-push';

type VercelReq = IncomingMessage & { body?: unknown };
type VercelRes = ServerResponse & {
  status?: (code: number) => VercelRes;
  json?: (body: unknown) => void;
};

const ALLOWED_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
];

const ALLOWED_PUSH_SUFFIXES = [
  '.notify.windows.com',
  '.push.mozilla.org',
  '.push.apple.com',
  '.push.samsungosp.com',
];

function isAllowedPushEndpoint(rawEndpoint: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || /^[0-9.:]+$/.test(host)) return false;
  if (ALLOWED_PUSH_HOSTS.includes(host)) return true;
  return ALLOWED_PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function sendJson(res: VercelRes, statusCode: number, body: unknown) {
  const statusFn = res.status;
  const jsonFn = res.json;
  if (typeof statusFn === 'function' && typeof jsonFn === 'function') {
    statusFn.call(res, statusCode);
    jsonFn.call(res, body);
    return;
  }
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: VercelReq): Promise<Record<string, unknown> | null> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 16_384) return null;
    chunks.push(buf);
  }
  if (chunks.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || '').trim() || 'mailto:notifications@blinkqr.app';

  if (!publicKey || !privateKey) {
    sendJson(res, 200, { ok: false, unconfigured: true });
    return;
  }

  const body = await readJsonBody(req);
  if (!body) {
    sendJson(res, 400, { ok: false, error: 'Invalid request body' });
    return;
  }

  const rawSub = body.subscription as
    | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    | undefined;
  const endpoint = typeof rawSub?.endpoint === 'string' ? rawSub.endpoint.trim() : '';
  const p256dh = typeof rawSub?.keys?.p256dh === 'string' ? rawSub.keys.p256dh.trim() : '';
  const auth = typeof rawSub?.keys?.auth === 'string' ? rawSub.keys.auth.trim() : '';

  if (
    !endpoint ||
    endpoint.length > 2048 ||
    !isAllowedPushEndpoint(endpoint) ||
    !p256dh ||
    p256dh.length > 512 ||
    !auth ||
    auth.length > 512
  ) {
    sendJson(res, 400, { ok: false, error: 'Invalid push subscription' });
    return;
  }

  const rawPayload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as {
    title?: unknown;
    body?: unknown;
    peerId?: unknown;
    fromUsername?: unknown;
    kind?: unknown;
  };
  const title =
    typeof rawPayload.title === 'string' && rawPayload.title.trim()
      ? rawPayload.title.trim().slice(0, 64)
      : 'BlinkQR';
  const kind = rawPayload.kind === 'image' ? 'image' : 'text';
  const textBody =
    kind === 'image'
      ? 'Sent you a photo'
      : typeof rawPayload.body === 'string' && rawPayload.body.trim()
        ? rawPayload.body.trim().slice(0, 200)
        : 'New message received';
  const rawPeerId = typeof rawPayload.peerId === 'string' ? rawPayload.peerId.trim() : '';
  const peerId = /^[a-zA-Z0-9_-]{4,48}$/.test(rawPeerId) ? rawPeerId : undefined;
  const rawFromUser =
    typeof rawPayload.fromUsername === 'string' ? rawPayload.fromUsername.trim().toLowerCase() : '';
  const fromUsername = /^[a-z0-9_]{3,24}$/.test(rawFromUser) ? rawFromUser : undefined;

  try {
    setVapidDetails(subject, publicKey, privateKey);
    await sendNotification(
      { endpoint, keys: { p256dh, auth } },
      JSON.stringify({ title, body: textBody, peerId, fromUsername, kind }),
      { TTL: 86_400, urgency: 'high' }
    );
    sendJson(res, 200, { ok: true });
  } catch (err) {
    const statusCode =
      err && typeof err === 'object' && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
    if (statusCode === 404 || statusCode === 410) {
      sendJson(res, 200, { ok: false, expired: true });
      return;
    }
    sendJson(res, 502, { ok: false, error: 'Push delivery failed' });
  }
}
