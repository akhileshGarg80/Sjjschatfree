import type { IncomingMessage, ServerResponse } from 'node:http';

type VercelRes = ServerResponse & {
  status?: (code: number) => VercelRes;
  json?: (body: unknown) => void;
};

export default function handler(_req: IncomingMessage, res: VercelRes) {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const configured = Boolean(publicKey && privateKey);

  const payload = {
    configured,
    publicKey: configured ? publicKey : null,
  };

  const statusFn = res.status;
  const jsonFn = res.json;
  if (typeof statusFn === 'function' && typeof jsonFn === 'function') {
    res.setHeader('Cache-Control', 'no-store');
    statusFn.call(res, 200);
    jsonFn.call(res, payload);
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}
