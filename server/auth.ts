import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getConfiguredAuthCredentials } from './env.ts';
import { getClaimedAdmin, saveClaimedAdmin } from './storage.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'amin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getSigningSecret(): string | null {
  const configured = (process.env.SESSION_SECRET || '').trim();
  // A per-instance fallback is acceptable only for local development. On Vercel,
  // every function instance must use the same explicitly configured signing key.
  return configured || (process.env.VERCEL === '1' ? null : EPHEMERAL_SECRET);
}

export function isSessionSigningConfigured(): boolean {
  return Boolean(getSigningSecret());
}

function sha256Equal(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signSessionToken(username: string): string {
  const secret = getSigningSecret();
  if (!secret) throw new Error('متغير SESSION_SECRET غير مضبوط على الخادم');
  const payload = Buffer.from(
    JSON.stringify({ u: username, exp: Date.now() + SESSION_TTL_MS }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): { valid: boolean; username?: string } {
  if (!token || !token.includes('.')) return { valid: false };
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return { valid: false };

  const secret = getSigningSecret();
  if (!secret) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');

  if (!sha256Equal(sig, expectedSig)) return { valid: false };

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || Date.now() > parsed.exp) {
      return { valid: false };
    }
    return { valid: true, username: parsed.u };
  } catch {
    return { valid: false };
  }
}

export function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return req.secure;
}

export function setSessionCookie(req: Request, res: Response, token: string) {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response) {
  const secure = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractSessionToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  if (cookies && cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  return undefined;
}

export function getAuthStatus(req: Request) {
  const envAuth = getConfiguredAuthCredentials();
  const claimed = getClaimedAdmin();
  const token = extractSessionToken(req);
  const verified = verifySessionToken(token);

  return {
    authenticated: verified.valid,
    username: verified.username || null,
    envConfigured: envAuth.configured,
    needsFirstRunClaim: process.env.VERCEL !== '1' && !envAuth.configured && !claimed,
    authSetupRequired: process.env.VERCEL === '1' && !envAuth.configured,
    sessionSecretConfigured: isSessionSigningConfigured(),
  };
}

export function verifyLoginCredentials(username: string, password: string): boolean {
  const envAuth = getConfiguredAuthCredentials();
  if (envAuth.configured) {
    return (
      sha256Equal(username.trim(), envAuth.username) &&
      sha256Equal(password, envAuth.password)
    );
  }

  // A first-run claim stored in /tmp is not durable or safe on serverless instances.
  if (process.env.VERCEL === '1') return false;
  const claimed = getClaimedAdmin();
  if (!claimed) return false;
  if (!sha256Equal(username.trim(), claimed.username)) return false;

  const derived = crypto.scryptSync(password, claimed.salt, 64).toString('hex');
  return sha256Equal(derived, claimed.passwordHash);
}

export function claimFirstRunAdmin(username: string, password: string): boolean {
  if (process.env.VERCEL === '1') {
    throw new Error('على Vercel يجب ضبط APP_USERNAME وAPP_PASSWORD كمتغيرات بيئة ثابتة بدلاً من إنشاء مدير داخل تخزين مؤقت.');
  }
  if (!isSessionSigningConfigured()) {
    throw new Error('يجب ضبط SESSION_SECRET على الخادم قبل إنشاء حساب المدير');
  }
  const envAuth = getConfiguredAuthCredentials();
  if (envAuth.configured) return false;
  if (getClaimedAdmin()) return false;

  const cleanUser = username.trim();
  if (cleanUser.length < 2 || password.length < 4) {
    throw new Error('يجب أن يكون اسم المستخدم حرفين على الأقل وكلمة المرور 4 أحرف على الأقل');
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
  saveClaimedAdmin({
    username: cleanUser,
    salt,
    passwordHash,
    claimedAt: new Date().toISOString(),
  });
  return true;
}

export function issueUserSession(req: Request, res: Response, username: string): string {
  const token = signSessionToken(username);
  setSessionCookie(req, res, token);
  return token;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractSessionToken(req);
  const verified = verifySessionToken(token);
  if (!verified.valid) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
    return;
  }

  // CSRF check for mutating requests using cookies
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasBearer =
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ');
    const hasCustomHeader = req.headers['x-requested-with'] === 'AminApp';
    if (!hasBearer && !hasCustomHeader) {
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (origin && host) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== String(host).split(',')[0].trim()) {
            res.status(403).json({ error: 'طلب غير مصرح به' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'طلب غير مصرح به' });
          return;
        }
      }
    }
  }

  (req as Request & { authUser?: string }).authUser = verified.username;
  next();
}
