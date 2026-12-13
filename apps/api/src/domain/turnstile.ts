import type { BookingBindings } from './public-booking';
export type PublicAction = 'photo' | 'contact' | 'recover' | 'review';
export class VerificationError extends Error {
  constructor(public readonly status: 400 | 503, message: string) { super(message); }
}
export async function verifyPublicTurnstile(env: BookingBindings, req: Request, action: PublicAction, token: unknown) {
  if (typeof token !== 'string' || !token.trim() || token.length > 2048) throw new VerificationError(400, 'Complete security verification.');
  const secret = env.TURNSTILE_SECRET_KEY;
  const host = env.TURNSTILE_HOSTNAME;
  const local = ['localhost', '127.0.0.1'].includes(new URL(req.url).hostname) && ['localhost', '127.0.0.1'].includes(host ?? '');
  const test = secret === '1x0000000000000000000000000000000AA';
  if (!secret || !host || (test && !local) || (!local && new URL(req.url).hostname !== host)) throw new VerificationError(503, 'Security verification unavailable.');
  let result: { success?: boolean; hostname?: string; action?: string };
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({secret, response: token}), signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw Error('Provider unavailable');
    result = await response.json();
  } catch { throw new VerificationError(503, 'Security verification unavailable. Try later.'); }
  if (result?.success !== true || (test ? result.hostname !== 'example.com' : result.hostname !== host || result.action !== action)) throw new VerificationError(400, 'Security verification failed. Try again.');
}
