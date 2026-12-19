import { GoogleGenAI } from '@google/genai';
import {
  getExecutionConfig,
  getGeneralKeys,
  getGeneralModels,
  getVisionKeys,
  getVisionModels,
} from './env.ts';

export const EGYPTIAN_LAWYER_SYSTEM_PROMPT = `أنت مساعد محامٍ مصري متمرس ودقيق، متخصص في القانون المصري وإجراءات التقاضي أمام المحاكم المصرية (المدنية، الجنائية، مجلس الدولة، الأسرة، الاقتصادية، العمل، النقض).

ضوابط قانونية صارمة لا يجوز مخالفتها مطلقاً:
1. يُمنع منعاً باتاً اختلاق أو تأليف أي نصوص قانونية أو أرقام مواد أو أحكام قضائية (نقض أو إدارية عليا أو دستورية) غير متأكد منها يقيناً بنسبة 100%. إذا لم تكن متأكداً يقيناً من رقم المادة أو رقم الطعن، فاذكر القاعدة القانونية المستقرة دون اختلاق رقم مادة أو حكم.
2. يُمنع منعاً باتاً اختلاق وقائع أو إضافة تواريخ أو أسماء أو مستندات أو مبالغ أو تفاصيل لم ترد صراحة في الأوراق أو الوقائع المقدمة من المحامي.
3. التزم بالدقة القانونية المصرية، والرصانة القضائية، وتسلسل الدفوع والطلبات وفق الأصول المعمول بها في المحاكم المصرية.`;

export const COMPLETION_MARKER = '<<<تم_الاكتمال>>>';

export interface StreamExecutionResult {
  text: string;
  completed: boolean;
  reason: 'done' | 'time_budget' | 'truncated';
  modelUsed: string;
  keyIndexUsed: number;
}

function createClient(apiKey: string, timeoutMs = 18000) {
  return new GoogleGenAI({
    apiKey,
    // Bound every upstream request so a stalled Google response cannot consume
    // the entire Vercel function lifetime.
    httpOptions: {
      headers: { 'User-Agent': 'amin-legal-assistant' },
      timeout: timeoutMs,
      // The SDK defaults to five HTTP attempts. This app already rotates keys/models;
      // hidden SDK retries can multiply latency until Vercel kills the function.
      retryOptions: { attempts: 1 },
    },
  });
}

function isQuotaExhausted(err: unknown): boolean {
  const value = err as {
    status?: number;
    code?: string;
    message?: string;
    error?: { status?: number; code?: string; message?: string };
  };
  const status = Number(value?.status ?? value?.error?.status ?? 0);
  const code = String(value?.code ?? value?.error?.code ?? '').toLowerCase();
  const message = String(value?.message ?? value?.error?.message ?? err ?? '').toLowerCase();

  // Rotate to another API key only for an explicit provider quota-exhaustion response.
  // Timeouts, network failures, overload/503, authentication and model errors do not
  // prove that this key has exhausted its quota.
  return (
    code.includes('resource_exhausted') ||
    message.includes('resource_exhausted') ||
    message.includes('quota_exceeded') ||
    message.includes('quota exceeded') ||
    message.includes('exceeded your current quota') ||
    (status === 429 && (message.includes('quota') || message.includes('resource exhausted')))
  );
}

export function cleanCompletionMarker(text: string): string {
  return text.replace(/<<<تم_الاكتمال>>>/g, '').trim();
}

export function looksIncomplete(text: string, requireMarker: boolean): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.includes(COMPLETION_MARKER)) return false;
  if (requireMarker) {
    // If marker was requested and stream ended without clear closing punctuation or mid-sentence
    const endsCleanly = /[.؟!»)\]\n]$/.test(trimmed);
    if (!endsCleanly) return true;
    // Also if it's a refutation missing final prompt tag
    if (trimmed.includes('[التقرير_التحليلي]') && !trimmed.includes('[رسالة_التوجيه_للصياغة]')) {
      return true;
    }
    return false;
  }
  return !/[.؟!»)\]\n]$/.test(trimmed) && trimmed.length > 400;
}

const rotationKeyCooldown = { general: new Map<string, number>(), vision: new Map<string, number>() };
const rotationPairCooldown = { general: new Map<string, number>(), vision: new Map<string, number>() };
const rotationInvalidKeys = { general: new Set<string>(), vision: new Set<string>() };
const rotationNextIndex = { general: 0, vision: 0 };

function isRotationCooling(map: Map<string, number>, id: string): boolean {
  const until = map.get(id) || 0;
  if (until <= Date.now()) { if (until) map.delete(id); return false; }
  return true;
}

function getRotationErrorKind(err: unknown): 'quota' | 'invalid' | 'temporary' | 'other' {
  const e = err as any;
  const status = Number(e?.status ?? e?.statusCode ?? e?.response?.status ?? e?.error?.status ?? 0);
  const message = String(e?.message ?? e?.error?.message ?? err ?? '').toLowerCase();
  const code = String(e?.code ?? e?.error?.code ?? '').toLowerCase();
  if (status === 401 || /api key not valid|invalid api key|api_key_invalid|key.{0,20}(invalid|revoked|deleted)/.test(message)) return 'invalid';
  if (code.includes('resource_exhausted') || message.includes('resource_exhausted') || /quota.{0,100}(exceed|exhaust)|(?:exceed|exhaust).{0,100}quota|current quota|daily quota/.test(message)) return 'quota';
  if ([408, 429, 503, 504].includes(status) || /timeout|timed out|aborted|high demand|service unavailable|temporarily unavailable|network|fetch failed|connection|socket|econn|overloaded/.test(message)) return 'temporary';
  return 'other';
}
async function runWithKeyAndModelPool(params: {
  pool: 'general' | 'vision';
  input: unknown;
  systemInstruction: string;
  requireMarker: boolean;
  startKeyIndex?: number;
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  const keys = params.pool === 'vision' ? getVisionKeys() : getGeneralKeys();
  const models = params.pool === 'vision' ? getVisionModels() : getGeneralModels();
  const { maxExecutionMs } = getExecutionConfig();

  if (keys.length === 0) {
    const varName =
      params.pool === 'vision' ? 'GEMINI_VISION_KEYS' : 'GEMINI_GENERAL_KEYS';
    throw new Error(
      `لم يتم ضبط مفاتيح ${params.pool === 'vision' ? 'الصور (OCR)' : 'الذكاء الاصطناعي العامة'} في متغيرات البيئة (${varName}).`
    );
  }

  const startedAt = Date.now();
  // Reserve 4 seconds margin so Vercel function responds cleanly before hard timeout
  const budgetMs = Math.max(5000, maxExecutionMs - 4000);
  const startOffset = Number.isInteger(params.startKeyIndex) ? (Number(params.startKeyIndex) % keys.length) : (rotationNextIndex[params.pool] % keys.length);
  rotationNextIndex[params.pool] = (startOffset + 1) % keys.length;

  let lastError: unknown = null;

  for (let kOffset = 0; kOffset < keys.length; kOffset++) {
    const keyIndex = (startOffset + kOffset) % keys.length;
    const apiKey = keys[keyIndex];
    if (rotationInvalidKeys[params.pool].has(apiKey) || isRotationCooling(rotationKeyCooldown[params.pool], apiKey)) {
      console.info('[GEMINI_KEY_COOLDOWN_SKIP]', { pool: params.pool, keyNumber: keyIndex + 1 });
      continue;
    }
    const ai = createClient(apiKey);

    let quotaExhaustedForKey = false;

    for (const model of models) {
      if (Date.now() - startedAt >= budgetMs) {
        return {
          text: '',
          completed: false,
          reason: 'time_budget',
          modelUsed: model,
          keyIndexUsed: keyIndex,
        };
      }

      let accumulated = '';
      let timedOut = false;
      let firstTextLogged = false;
      const requestStartedAt = Date.now();
      const requestTag = `${params.pool}:${keyIndex + 1}:${model}`;
      if (isRotationCooling(rotationPairCooldown[params.pool], `${apiKey}:${model}`)) continue;

      console.info('[GEMINI_REQUEST_START]', {
        requestTag,
        pool: params.pool,
        keyNumber: keyIndex + 1,
        model,
        inputKind: params.pool === 'vision' ? 'image+text' : 'text',
        inputBytes: params.pool === 'vision'
          ? String((params.input as Array<{ data?: string }>)[0]?.data || '').length
          : String(params.input || '').length,
        at: new Date().toISOString(),
      });

      try {
        const rawInput = params.input as
          | string
          | Array<{ type?: string; text?: string; mime_type?: string; data?: string }>;
        const contents = typeof rawInput === 'string'
          ? [{ role: 'user' as const, parts: [{ text: rawInput }] }]
          : [{
              role: 'user' as const,
              parts: rawInput.map((part) =>
                part.type === 'image'
                  ? { inlineData: { mimeType: part.mime_type || 'image/jpeg', data: part.data || '' } }
                  : { text: part.text || '' }
              ),
            }];
        const stream = await ai.models.generateContentStream({
          model,
          contents,
          config: { systemInstruction: params.systemInstruction },
        });

        console.info('[GEMINI_STREAM_OPEN]', {
          requestTag,
          elapsedMs: Date.now() - requestStartedAt,
        });

        for await (const event of stream) {
          if (params.abortSignal?.aborted) {
            throw new Error('تم إيقاف المهمة بواسطة المستخدم');
          }
          if (
            event.event_type === 'step.delta' &&
            event.delta.type === 'text' &&
            event.delta.text
          ) {
            accumulated += event.delta.text;
            if (!firstTextLogged) {
              firstTextLogged = true;
              console.info('[GEMINI_FIRST_TEXT]', {
                requestTag,
                elapsedMs: Date.now() - requestStartedAt,
              });
            }
          }
          if (Date.now() - startedAt >= budgetMs) {
            timedOut = true;
            break;
          }
        }

        if (timedOut) {
          console.warn('[GEMINI_BUDGET_EXHAUSTED]', {
            requestTag,
            elapsedMs: Date.now() - requestStartedAt,
            outputChars: accumulated.length,
          });
          return {
            text: accumulated,
            completed: false,
            reason: 'time_budget',
            modelUsed: model,
            keyIndexUsed: keyIndex,
          };
        }

        const incomplete = looksIncomplete(accumulated, params.requireMarker);
        console.info('[GEMINI_REQUEST_COMPLETE]', {
          requestTag,
          elapsedMs: Date.now() - requestStartedAt,
          outputChars: accumulated.length,
          completed: !incomplete,
        });
        return {
          text: accumulated,
          completed: !incomplete,
          reason: incomplete ? 'truncated' : 'done',
          modelUsed: model,
          keyIndexUsed: keyIndex,
        };
      } catch (err) {
        if (params.abortSignal?.aborted) throw err;
        lastError = err;
        const errorValue = err as { status?: number; code?: string; message?: string };
        console.error('[GEMINI_REQUEST_ERROR]', {
          requestTag,
          elapsedMs: Date.now() - requestStartedAt,
          status: errorValue?.status || null,
          code: errorValue?.code || null,
          message: String(errorValue?.message || err || 'Unknown Gemini error')
            .replace(/AIza[\w-]{20,}/g, '[REDACTED]')
            .replace(/\bAQ[\w-]{20,}\b/g, '[REDACTED]')
            .slice(0, 300),
          outputChars: accumulated.length,
        });
        // If partial text was streamed before mid-stream interruption, preserve it for continuation.
        if (accumulated.trim().length > 80) {
          return {
            text: accumulated,
            completed: false,
            reason: 'truncated',
            modelUsed: model,
            keyIndexUsed: keyIndex,
          };
        }
        const failureKind = getRotationErrorKind(err);
        if (failureKind === 'quota') {
          quotaExhaustedForKey = true;
          rotationKeyCooldown[params.pool].set(apiKey, Date.now() + 60_000);
          console.warn('[GEMINI_KEY_QUOTA_EXHAUSTED]', { pool: params.pool, keyNumber: keyIndex + 1, model });
          break;
        }
        if (failureKind === 'invalid') {
          rotationInvalidKeys[params.pool].add(apiKey);
          rotationKeyCooldown[params.pool].set(apiKey, Number.MAX_SAFE_INTEGER);
          console.warn('[GEMINI_KEY_INVALID]', { pool: params.pool, keyNumber: keyIndex + 1, model });
          break;
        }
        if (failureKind === 'temporary') {
          const status = Number(errorValue?.status || (err as any)?.statusCode || 0);
          const message = String(errorValue?.message || err || '').toLowerCase();
          const cooldownMs = status === 503 || /high demand|service unavailable/.test(message) ? 30_000
            : status === 504 || /timeout|timed out|network|connection|socket|econn|fetch failed/.test(message) ? 12_000
            : 15_000;
          rotationPairCooldown[params.pool].set(`${apiKey}:${model}`, Date.now() + cooldownMs);
        }
        console.warn('[GEMINI_ROTATION_NEXT_ATTEMPT]', {
          pool: params.pool,
          keyNumber: keyIndex + 1,
          failedModel: model,
          failureKind,
          nextAction: 'try_next_model_or_key',
        });
        continue;
      }
    }

    if (!quotaExhaustedForKey) {
      console.info('[GEMINI_KEY_ROTATION_CONTINUE]', {
        pool: params.pool,
        keyNumber: keyIndex + 1,
        reason: 'no_success_on_current_key_try_next_key',
      });
    }
  }

  const fallbackMsg =
    lastError instanceof Error ? lastError.message : 'تعذر الاتصال بجميع المفاتيح والنماذج المتاحة حالياً.';
  throw new Error(
    `فشلت محاولات Gemini على جميع المفاتيح المتاحة. السبب الأخير: ${fallbackMsg}`
  );
}

export async function runVisionOcrStep(params: {
  base64Data: string;
  mimeType: string;
  fileName: string;
  previousPartial?: string;
  keyOffset?: number;
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  const isContinuation = Boolean(params.previousPartial?.trim());
  const tail = isContinuation ? params.previousPartial!.slice(-800) : '';

  const prompt = isContinuation
    ? `أكمل استخراج النص الحرفي من هذه الصورة (${params.fileName}) من النقطة التي توقفت عندها تماماً دون تكرار ما سبق.
آخر ما تم استخراجه:
${tail}
إذا أتممت كامل نص الصورة اختم في آخر سطر مستقل بـ ${COMPLETION_MARKER}`
    : `استخرج كامل النص العربي والأرقام والتواريخ والأسماء والأختام المطبوعة أو المكتوبة بدقة حرفية تامة من هذا المستند (${params.fileName}).
- انقل النص كما هو دون تلخيص أو حذف أو تعديل أو استنتاج وقائع غير موجودة.
- حافظ على ترتيب الفقرات والجداول قدر الإمكان.
- عند الانتهاء التام من استخراج كامل المستند اختم بسطر مستقل يحتوي على ${COMPLETION_MARKER}`;

  return runWithKeyAndModelPool({
    pool: 'vision',
    input: [
      {
        type: 'image',
        mime_type: params.mimeType,
        data: params.base64Data,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    systemInstruction:
      'أنت محرك نسخ واستخراج نصوص قانونية (OCR) فائق الدقة للمستندات القضائية المصرية. استخرج النص الموجود في الصورة حرفياً فقط دون تأليف أو إضافات.',
    requireMarker: true,
    startKeyIndex: params.keyOffset,
    abortSignal: params.abortSignal,
  });
}

export async function runGeneralTextStep(params: {
  prompt: string;
  systemInstruction?: string;
  previousPartial?: string;
  requireMarker?: boolean;
  keyOffset?: number;
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  const isContinuation = Boolean(params.previousPartial?.trim());
  const tail = isContinuation ? params.previousPartial!.slice(-1400) : '';
  const requireMarker = params.requireMarker ?? true;

  const finalInput = isContinuation
    ? `${params.prompt}

---
ملاحظة استكمال تلقائي: لقد سبق أن بدأت الإجابة وتوقف النص عند المقطع التالي، فأكمل الصياغة فوراً من حيث توقفت تماماً دون إعادة أو تكرار أي جزء سبق كتابته، مع الحفاظ على نفس النسق والضوابط:
...${tail}
---
أكمل من النقطة التالية مباشرةً، وعند إتمام كامل الإجابة اختم بـ ${COMPLETION_MARKER}`
    : requireMarker
      ? `${params.prompt}\n\n(ملاحظة تنظيمية: عند الانتهاء التام من كامل المطلوب، ضع في آخر سطر عبارة ${COMPLETION_MARKER})`
      : params.prompt;

  return runWithKeyAndModelPool({
    pool: 'general',
    input: finalInput,
    systemInstruction: params.systemInstruction || EGYPTIAN_LAWYER_SYSTEM_PROMPT,
    requireMarker,
    startKeyIndex: params.keyOffset,
    abortSignal: params.abortSignal,
  });
}


export type GeminiDiagnosticStage =
  | 'request_started'
  | 'waiting_for_provider'
  | 'response_received'
  | 'text_received'
  | 'completed';

export interface GeminiModelDiagnostic {
  model: string;
  success: boolean;
  durationMs: number;
  stage: GeminiDiagnosticStage;
  statusCode?: number;
  error?: string;
}

export interface GeminiDiagnosticResult {
  pool: 'general' | 'vision';
  keyLabel: string;
  success: boolean;
  modelUsed: string | null;
  durationMs: number;
  models: GeminiModelDiagnostic[];
}

function diagnosticError(err: unknown): { statusCode?: number; message: string } {
  const value = err as {
    status?: number; statusCode?: number; code?: string; message?: string;
    error?: { status?: number; code?: string; message?: string };
    response?: { status?: number };
  };
  const candidateStatus = Number(
    value?.status ?? value?.statusCode ?? value?.response?.status ?? value?.error?.status
  );
  const statusCode = Number.isFinite(candidateStatus) && candidateStatus > 0 ? candidateStatus : undefined;
  const raw = String(value?.message || value?.error?.message || value?.code || 'تعذر الاتصال بخدمة Gemini');
  const safe = raw
    .replace(/AIza[\w-]{20,}/g, '[مخفي]')
    .replace(/\bAQ[\w-]{20,}\b/g, '[مخفي]')
    .replace(/key=[^&\s]+/gi, 'key=[مخفي]')
    .replace(/https?:\/\/[^\s]+/g, '[رابط محذوف]')
    .slice(0, 180);
  return { ...(statusCode ? { statusCode } : {}), message: safe };
}

async function testGeminiRequest(
  apiKey: string,
  model: string,
  pool: 'general' | 'vision',
  onStage: (stage: GeminiDiagnosticStage) => void,
): Promise<void> {
  const input = pool === 'general'
    ? {
        contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }],
        generationConfig: { maxOutputTokens: 8 },
      }
    : {
        contents: [{
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: 'image/png',
                data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
              },
            },
            { text: 'Connection test only. Reply OK.' },
          ],
        }],
        generationConfig: { maxOutputTokens: 8 },
      };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12_000);
  onStage('request_started');
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(input),
        signal: controller.signal,
      },
    );
    onStage('response_received');

    const raw = await response.text();
    let data: any = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }

    if (!response.ok) {
      const providerMessage = String(data?.error?.message || raw || response.statusText || 'Provider request failed')
        .replace(/AIza[\w-]{20,}/g, '[مخفي]')
        .replace(/\bAQ[\w-]{20,}\b/g, '[مخفي]')
        .slice(0, 180);
      const error = new Error(providerMessage) as Error & { status?: number; statusCode?: number };
      error.status = response.status;
      error.statusCode = response.status;
      throw error;
    }

    const responseText = Array.isArray(data?.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
          .map((part: any) => typeof part?.text === 'string' ? part.text : '')
          .join('')
          .trim()
      : '';
    if (!responseText) {
      throw new Error('وصل رد HTTP ناجح من Google لكن لم يصل نص مولّد من النموذج');
    }
    onStage('text_received');
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('انتهت مهلة انتظار رد Gemini بعد 12 ثانية');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function runGeminiConnectionDiagnostics(): Promise<GeminiDiagnosticResult[]> {
  const pools = [
    { pool: 'general' as const, keys: getGeneralKeys(), models: getGeneralModels() },
    { pool: 'vision' as const, keys: getVisionKeys(), models: getVisionModels() },
  ];

  const checks = pools.flatMap(({ pool, keys, models }) =>
    keys.map(async (key, index): Promise<GeminiDiagnosticResult> => {
      const startedAt = Date.now();
      const modelResults: GeminiModelDiagnostic[] = [];

      // Test every configured model independently; never label a key invalid
      // merely because one model timed out.
      for (const model of models) {
        const modelStartedAt = Date.now();
        let stage: GeminiDiagnosticStage = 'request_started';
        try {
          await testGeminiRequest(key, model, pool, (nextStage) => { stage = nextStage; });
          stage = 'completed';
          modelResults.push({
            model,
            success: true,
            durationMs: Date.now() - modelStartedAt,
            stage,
          });
        } catch (err) {
          const failure = diagnosticError(err);
          const message = failure.message;
          const isTimeout = /timeout|timed out|انتهت مهلة/i.test(message);
          modelResults.push({
            model,
            success: false,
            durationMs: Date.now() - modelStartedAt,
            stage: failure.statusCode
              ? 'response_received'
              : isTimeout && stage === 'request_started'
                ? 'waiting_for_provider'
                : stage,
            ...(failure.statusCode ? { statusCode: failure.statusCode } : {}),
            error: message,
          });
        }
      }

      const firstSuccess = modelResults.find((item) => item.success);
      return {
        pool,
        keyLabel: `مفتاح ${index + 1}`,
        success: Boolean(firstSuccess),
        modelUsed: firstSuccess?.model || null,
        durationMs: Date.now() - startedAt,
        models: modelResults,
      };
    })
  );

  return Promise.all(checks);
}
