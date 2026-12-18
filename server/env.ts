import dotenv from 'dotenv';

dotenv.config();

// Stable Gemini models currently supported by the Gemini Developer API.
// Prefer Gemini 4 Hydrogen, then fall back to Gemini 3.8 Flash and 3.5 Flash-Lite.
const DEFAULT_MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];

function parseKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
}

function collectNumberedKeys(prefix: string): string[] {
  const entries: Array<{ idx: number; val: string }> = [];
  const regex = new RegExp(`^${prefix}(\\d+)$`);
  for (const [envKey, envVal] of Object.entries(process.env)) {
    const match = envKey.match(regex);
    if (match && envVal && envVal.trim()) {
      entries.push({ idx: Number(match[1]), val: envVal.trim() });
    }
  }
  entries.sort((a, b) => a.idx - b.idx);
  return entries.map((e) => e.val);
}

function uniqueOrdered(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function getGeneralKeys(): string[] {
  const combined = [
    ...parseKeyList(process.env.GEMINI_GENERAL_KEYS),
    ...collectNumberedKeys('GEMINI_GENERAL_KEY_'),
  ];
  return uniqueOrdered(combined);
}

export function getVisionKeys(): string[] {
  const combined = [
    ...parseKeyList(process.env.GEMINI_VISION_KEYS),
    ...collectNumberedKeys('GEMINI_VISION_KEY_'),
  ];
  return uniqueOrdered(combined);
}

export function getGeneralModels(): string[] {
  const parsed = parseKeyList(process.env.GEMINI_GENERAL_MODELS);
  return parsed.length > 0 ? parsed.slice(0, 3) : [...DEFAULT_MODELS];
}

export function getVisionModels(): string[] {
  const parsed = parseKeyList(process.env.GEMINI_VISION_MODELS);
  return parsed.length > 0 ? parsed.slice(0, 3) : [...DEFAULT_MODELS];
}

export function getExecutionConfig() {
  const rawMaxMs = Number(process.env.VERCEL_MAX_EXECUTION_MS || 25000);
  const maxExecutionMs = Number.isFinite(rawMaxMs)
    ? Math.max(8000, Math.min(55000, rawMaxMs))
    : 25000;

  const rawCont = Number(process.env.MAX_AUTO_CONTINUATIONS || 6);
  const maxAutoContinuations = Number.isFinite(rawCont)
    ? Math.max(1, Math.min(15, rawCont))
    : 6;

  return { maxExecutionMs, maxAutoContinuations };
}

export function getVapidConfig() {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@example.com').trim();
  return {
    enabled: Boolean(publicKey && privateKey),
    publicKey,
    privateKey,
    subject,
  };
}

export function getConfiguredAuthCredentials(): {
  configured: boolean;
  username: string;
  password: string;
} {
  const username = (process.env.APP_USERNAME || '').trim();
  const password = (process.env.APP_PASSWORD || '').trim();
  return {
    configured: Boolean(username && password),
    username,
    password,
  };
}
