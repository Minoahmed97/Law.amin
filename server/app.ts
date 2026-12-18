import express from 'express';
import crypto from 'node:crypto';
import { getRun, resumeHook, start } from 'workflow/api';
import { runAminTaskWorkflow } from '../workflows/amin-task.ts';
import { workflowSmokeTest } from '../workflows/smoke-test.ts';
import type { PushSubscriptionPayload } from './push.ts';
import cookieParser from 'cookie-parser';
import {
  claimFirstRunAdmin,
  clearSessionCookie,
  getAuthStatus,
  isSessionSigningConfigured,
  issueUserSession,
  requireAuth,
  verifyLoginCredentials,
} from './auth.ts';
import {
  getConfiguredAuthCredentials,
  getExecutionConfig,
  getGeneralKeys,
  getGeneralModels,
  getVapidConfig,
  getVisionKeys,
  getVisionModels,
} from './env.ts';
import { sendPushToAll, sendPushToSubscription } from './push.ts';
import { runGeminiConnectionDiagnostics } from './gemini.ts';
import {
  addPushSubscription,
  deleteTask,
  getTaskById,
  getUploadedFile,
  listTasks,
  removePushSubscription,
  saveUploadedFile,
  saveTask,
  type ServerTask,
  type ServerTaskType,
} from './storage.ts';
import {
  cancelServerTask,
  createServerTask,
  executeTaskNextStep,
} from './taskRunner.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Vercel maps the single api/index.ts function to /api. Rewrite wildcard
  // requests back into their original Express route before route matching.
  app.use((req, _res, next) => {
    try {
      const requestUrl = new URL(req.url || '/', 'http://localhost');
      const forwardedPath = requestUrl.searchParams.get('__route');
      if (forwardedPath) {
        requestUrl.searchParams.delete('__route');
        const safePath = forwardedPath
          .split('/')
          .filter((segment) => segment && segment !== '.' && segment !== '..')
          .join('/');
        req.url = `/api/${safePath}${requestUrl.search}`;
      }
    } catch {
      // Leave malformed forwarded paths unchanged; normal route handling rejects them.
    }
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/workflow-smoke', async (_req, res) => {
    if (process.env.AMIN_WORKFLOW_SMOKE_TEST !== '1') {
      res.status(404).json({ error: 'غير متاح' });
      return;
    }
    try {
      const hookToken = `amin-smoke-${crypto.randomUUID()}`;
      const run = await start(workflowSmokeTest, [hookToken]);
      const chunks = [
        { index: 0, value: 'workflow-' },
        { index: 1, value: 'hook-ok' },
      ];

      for (const chunk of chunks) {
        let resumed = false;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          try {
            await resumeHook(hookToken, chunk);
            resumed = true;
            break;
          } catch {
            if (attempt < 19) {
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
          }
        }
        if (!resumed) throw new Error('تعذر إرسال جزء اختبار Workflow');
      }

      const result = await run.returnValue;
      const now = new Date().toISOString();
      const smokeTask: ServerTask = {
        id: `workflow-smoke-task-${crypto.randomUUID()}`,
        type: 'ocr_batch',
        title: 'Workflow task smoke test',
        status: 'queued',
        currentStepIndex: 0,
        partialText: '',
        continuationCount: 0,
        steps: [],
        payload: {},
        createdAt: now,
        updatedAt: now,
      };
      const taskRun = await start(runAminTaskWorkflow, [smokeTask, undefined, undefined]);
      const taskResult = (await taskRun.returnValue) as ServerTask;
      const taskStreamReader = taskRun.getReadable({ startIndex: -1 }).getReader();
      const latestSnapshot = await taskStreamReader.read();
      await taskStreamReader.cancel().catch(() => {});
      const streamedTask = latestSnapshot.value as ServerTask | undefined;
      const taskOk = taskResult.status === 'completed' && streamedTask?.status === 'completed';
      res.json({
        ok: result === 'workflow-hook-ok' && taskOk,
        result,
        taskStatus: taskResult.status,
        streamStatus: streamedTask?.status,
        runId: run.runId,
        taskRunId: taskRun.runId,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'تعذر تشغيل اختبار Workflow',
      });
    }
  });

  // Authentication Routes
  app.get('/api/auth/status', (req, res) => {
    res.json(getAuthStatus(req));
  });

  app.post('/api/auth/login', (req, res) => {
    if (process.env.VERCEL === '1' && !getConfiguredAuthCredentials().configured) {
      res.status(503).json({ error: 'بيانات دخول المدير غير مضبوطة. أضف APP_USERNAME وAPP_PASSWORD إلى متغيرات بيئة Vercel.' });
      return;
    }
    if (!isSessionSigningConfigured()) {
      res.status(503).json({ error: 'تسجيل الدخول متوقف مؤقتاً: SESSION_SECRET غير مضبوط على الخادم' });
      return;
    }
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');

    if (!username.trim() || !password) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
      return;
    }

    if (!verifyLoginCredentials(username, password)) {
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      return;
    }

    const token = issueUserSession(req, res, username.trim());
    res.json({ authenticated: true, username: username.trim(), token });
  });

  app.post('/api/auth/claim', (req, res) => {
    if (process.env.VERCEL === '1') {
      res.status(503).json({ error: 'إنشاء المدير من التخزين المؤقت غير متاح على Vercel. اضبط APP_USERNAME وAPP_PASSWORD من إعدادات البيئة.' });
      return;
    }
    if (!isSessionSigningConfigured()) {
      res.status(503).json({ error: 'لا يمكن إنشاء حساب المدير قبل ضبط SESSION_SECRET على الخادم' });
      return;
    }
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    try {
      const claimed = claimFirstRunAdmin(username, password);
      if (!claimed) {
        res.status(403).json({
          error: 'بيانات الدخول مضبوطة بالفعل ولا يمكن إعادة التعيين من الواجهة',
        });
        return;
      }
      const token = issueUserSession(req, res, username.trim());
      res.json({ authenticated: true, username: username.trim(), token });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر حفظ بيانات الدخول',
      });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Admin-only live connectivity test. Never returns API keys or raw credentials.
  app.post('/api/diagnostics/gemini', requireAuth, async (_req, res) => {
    const startedAt = Date.now();
    console.info('[GEMINI_DIAGNOSTICS_START]', { at: new Date().toISOString() });
    try {
      const results = await runGeminiConnectionDiagnostics();
      console.info('[GEMINI_DIAGNOSTICS_COMPLETE]', {
        elapsedMs: Date.now() - startedAt,
        totalChecks: results.length,
        successfulChecks: results.filter((item) => item.success).length,
      });
      const general = results.filter((item) => item.pool === 'general');
      const vision = results.filter((item) => item.pool === 'vision');
      res.json({
        checkedAt: new Date().toISOString(),
        general: {
          configuredKeys: general.length,
          successfulKeys: new Set(general.filter((item) => item.success).map((item) => item.keyLabel)).size,
          results: general,
        },
        vision: {
          configuredKeys: vision.length,
          successfulKeys: new Set(vision.filter((item) => item.success).map((item) => item.keyLabel)).size,
          results: vision,
        },
      });
    } catch (err) {
      console.error('[GEMINI_DIAGNOSTICS_ERROR]', {
        elapsedMs: Date.now() - startedAt,
        message: err instanceof Error ? err.message.slice(0, 250) : 'Unknown error',
      });
      res.status(500).json({ error: 'تعذر إكمال اختبار اتصال Gemini' });
    }
  });

  // Capabilities (never exposes raw keys or passwords)
  app.get('/api/config/capabilities', requireAuth, (_req, res) => {
    const vapid = getVapidConfig();
    const exec = getExecutionConfig();
    res.json({
      generalKeysCount: getGeneralKeys().length,
      visionKeysCount: getVisionKeys().length,
      generalModelsCount: getGeneralModels().length,
      visionModelsCount: getVisionModels().length,
      vapidEnabled: vapid.enabled,
      vapidPublicKey: vapid.enabled ? vapid.publicKey : null,
      maxExecutionMs: exec.maxExecutionMs,
      maxAutoContinuations: exec.maxAutoContinuations,
      isVercel: process.env.VERCEL === '1',
    });
  });

  // Web Push Subscriptions
  app.post('/api/push/subscribe', requireAuth, (req, res) => {
    const endpoint = String(req.body?.endpoint || '');
    const p256dh = String(req.body?.keys?.p256dh || '');
    const auth = String(req.body?.keys?.auth || '');
    if (!endpoint || !p256dh || !auth) {
      res.status(400).json({ error: 'بيانات الاشتراك في الإشعارات غير مكتملة' });
      return;
    }
    addPushSubscription({
      endpoint,
      keys: { p256dh, auth },
      createdAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', requireAuth, (req, res) => {
    const endpoint = String(req.body?.endpoint || '');
    if (endpoint) removePushSubscription(endpoint);
    res.json({ ok: true });
  });

  app.post('/api/push/test', requireAuth, async (req, res) => {
    const raw = req.body?.pushSubscription;
    const subscription: PushSubscriptionPayload | undefined =
      raw &&
      typeof raw.endpoint === 'string' &&
      raw.endpoint.startsWith('https://') &&
      typeof raw.keys?.p256dh === 'string' &&
      typeof raw.keys?.auth === 'string'
        ? {
            endpoint: raw.endpoint,
            keys: { p256dh: raw.keys.p256dh, auth: raw.keys.auth },
          }
        : undefined;

    const result = subscription
      ? await sendPushToSubscription(subscription, {
          title: 'أمين — اختبار الإشعارات',
          body: 'إشعارات الخلفية تعمل بنجاح.',
        })
      : await sendPushToAll({
          title: 'أمين — اختبار الإشعارات',
          body: 'إشعارات الخلفية تعمل بنجاح.',
        });
    res.json(result);
  });

  // Local File Storage Routes
  app.post('/api/files/upload', requireAuth, (req, res) => {
    const name = String(req.body?.name || 'document');
    const mimeType = String(req.body?.mimeType || 'application/octet-stream');
    const kind = String(req.body?.kind || 'image') as
      | 'image'
      | 'pdf_page'
      | 'pdf_text'
      | 'word';
    const base64Data = String(req.body?.base64Data || '');

    if (!base64Data) {
      res.status(400).json({ error: 'محتوى الملف فارغ' });
      return;
    }

    try {
      console.info('[OCR_UPLOAD_RECEIVED]', { name: name.slice(0, 120), mimeType, kind, encodedChars: base64Data.length, at: new Date().toISOString() });
      const record = saveUploadedFile({ name, mimeType, kind, base64Data });
      console.info('[OCR_FILE_PERSISTED]', { fileId: record.id, size: record.size, mimeType: record.mimeType, kind: record.kind, at: new Date().toISOString() });
      res.json({ file: record });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر حفظ الملف على السيرفر',
      });
    }
  });

  app.get('/api/files/:fileId', requireAuth, (req, res) => {
    try {
      const found = getUploadedFile(String(req.params.fileId || ''));
      if (!found) {
        res.status(404).json({ error: 'الملف غير موجود' });
        return;
      }
      res.json({
        meta: found.meta,
        base64Data: found.buffer.toString('base64'),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'معرف ملف غير صالح',
      });
    }
  });

  // Background Sequential Tasks Routes
  const inFlightSteps = new Set<string>();

  app.get('/api/tasks', requireAuth, (_req, res) => {
    res.json({ tasks: listTasks() });
  });

  app.get('/api/tasks/:id', requireAuth, async (req, res) => {
    const taskId = String(req.params.id || '');
    const cachedTask = getTaskById(taskId);
    const runId = String(req.query.runId || cachedTask?.workflowRunId || '');

    if (runId) {
      try {
        const run = await getRun(runId);
        const runStatus = String(await run.status);

        if (runStatus === 'completed') {
          const result = (await run.returnValue) as ServerTask;
          const finalTask: ServerTask = {
            ...result,
            workflowRunId: runId,
            workflowHookToken: cachedTask?.workflowHookToken || result.workflowHookToken,
          };
          saveTask(finalTask);
          res.json({ task: finalTask, workflowStatus: runStatus });
          return;
        }

        if (runStatus === 'failed' || runStatus === 'cancelled') {
          let errorMessage = runStatus === 'cancelled' ? 'تم إيقاف المهمة بواسطة المستخدم' : 'تعذر إكمال المهمة';
          if (runStatus === 'failed') {
            try {
              await run.returnValue;
            } catch (error) {
              if (error instanceof Error) errorMessage = error.message;
            }
          }
          const terminalTask: ServerTask | undefined = cachedTask
            ? {
                ...cachedTask,
                status: runStatus === 'cancelled' ? 'cancelled' : 'failed',
                error: errorMessage,
                workflowRunId: runId,
              }
            : undefined;
          if (terminalTask) saveTask(terminalTask);
          res.json({ task: terminalTask, workflowStatus: runStatus, error: errorMessage });
          return;
        }

        res.json({ workflowStatus: runStatus });
        return;
      } catch (error) {
        res.status(404).json({
          error: error instanceof Error ? error.message : 'تعذر استعادة حالة المهمة',
        });
        return;
      }
    }

    if (!cachedTask) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }
    res.json({ task: cachedTask });
  });

  app.get('/api/tasks/:id/stream', requireAuth, async (req, res) => {
    const runId = String(req.query.runId || '');
    if (!runId) {
      res.status(400).json({ error: 'معرف سير المهمة غير موجود' });
      return;
    }

    try {
      const run = await getRun(runId);
      const stream = run.getReadable({ startIndex: -1 });
      const reader = stream.getReader();

      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      res.on('close', () => {
        void reader.cancel().catch(() => {});
      });

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(`${JSON.stringify(value)}\n`);
        }
        if (!res.writableEnded) res.end();
      } catch (error) {
        if (!res.writableEnded) res.end();
      }
    } catch (error) {
      if (!res.headersSent) {
        res.status(404).json({
          error: error instanceof Error ? error.message : 'تعذر فتح مسار تحديثات المهمة',
        });
      }
    }
  });

  app.post('/api/tasks/:id/input', requireAuth, async (req, res) => {
    const taskId = String(req.params.id || '');
    const hookToken = String(req.body?.hookToken || '');
    const stepId = String(req.body?.stepId || '');
    const chunkData = String(req.body?.chunkData || '');
    const mimeType = String(req.body?.mimeType || 'image/jpeg');
    const chunkIndex = Number(req.body?.chunkIndex);
    const chunkCount = Number(req.body?.chunkCount);

    if (
      !hookToken.startsWith(`amin-ocr-${taskId}-`) ||
      !stepId ||
      !chunkData ||
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(chunkCount) ||
      chunkCount < 1 ||
      chunkCount > 100 ||
      chunkIndex < 0 ||
      chunkIndex >= chunkCount
    ) {
      res.status(400).json({ error: 'بيانات جزء OCR غير مكتملة أو غير صالحة' });
      return;
    }
    if (chunkData.length > 3_000_000) {
      res.status(413).json({ error: 'حجم جزء صفحة OCR أكبر من حد الإرسال الآمن' });
      return;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        const resumed = await resumeHook(hookToken, {
          taskId,
          stepId,
          chunkIndex,
          chunkCount,
          chunkData,
          mimeType,
        });
        res.json({ ok: true, runId: resumed.runId, chunkIndex });
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 19) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    }

    res.status(404).json({
      error: lastError instanceof Error ? lastError.message : 'تعذر استكمال جزء OCR',
    });
  });

  app.post('/api/tasks/create', requireAuth, async (req, res) => {
    const type = String(req.body?.type || '') as ServerTaskType;
    const title = String(req.body?.title || 'مهمة جديدة');
    const caseId = req.body?.caseId ? String(req.body.caseId) : undefined;
    const payload =
      req.body?.payload && typeof req.body.payload === 'object'
        ? (req.body.payload as Record<string, unknown>)
        : {};
    const steps = Array.isArray(req.body?.steps)
      ? (req.body.steps as Array<{
          id: string;
          label: string;
          fileId?: string;
          localFileId?: string;
          mimeType?: string;
          documentId?: string;
          documentName?: string;
          documentKind?: 'image' | 'pdf';
          pageNumber?: number;
          initialText?: string;
        }>)
      : [];

    const allowedTypes: ServerTaskType[] = [
      'ocr_batch',
      'refutation',
      'drafting',
      'style_analysis',
      'case_summary',
      'chat_action',
    ];
    if (!allowedTypes.includes(type)) {
      res.status(400).json({ error: 'نوع المهمة غير صالح' });
      return;
    }

    const task = createServerTask({ type, title, caseId, payload, steps });
    const rawPushSubscription = req.body?.pushSubscription;
    const pushSubscription: PushSubscriptionPayload | undefined =
      rawPushSubscription &&
      typeof rawPushSubscription.endpoint === 'string' &&
      rawPushSubscription.endpoint.startsWith('https://') &&
      typeof rawPushSubscription.keys?.p256dh === 'string' &&
      typeof rawPushSubscription.keys?.auth === 'string'
        ? {
            endpoint: rawPushSubscription.endpoint,
            keys: {
              p256dh: rawPushSubscription.keys.p256dh,
              auth: rawPushSubscription.keys.auth,
            },
          }
        : undefined;
    task.pushSubscriptionAttached = Boolean(pushSubscription);
    saveTask(task);

    const pendingOcrSteps = type === 'ocr_batch'
      ? task.steps.filter((step) => step.status === 'pending')
      : [];
    const hookToken = pendingOcrSteps.length > 0
      ? `amin-ocr-${task.id}-${crypto.randomUUID()}`
      : undefined;

    if (hookToken) {
      task.workflowHookToken = hookToken;
      saveTask(task);
    }

    try {
      const run = await start(runAminTaskWorkflow, [task, hookToken, pushSubscription]);
      task.workflowRunId = run.runId;
      saveTask(task);
      res.json({ task });
    } catch (error) {
      task.status = 'failed';
      task.error = error instanceof Error ? error.message : 'تعذر بدء سير المهمة';
      saveTask(task);
      res.status(500).json({ error: task.error });
    }
  });

  app.post('/api/tasks/:id/step', requireAuth, async (req, res) => {
    const taskId = String(req.params.id || '');
    const existing = getTaskById(taskId);
    if (!existing) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }

    if (inFlightSteps.has(taskId)) {
      res.json({ task: existing, busy: true });
      return;
    }

    inFlightSteps.add(taskId);
    const stepStartedAt = Date.now();
    console.info('[AI_TASK_STEP_RECEIVED]', {
      taskId,
      taskType: existing.type,
      status: existing.status,
      currentStepIndex: existing.currentStepIndex,
      at: new Date().toISOString(),
    });
    try {
      const updated = await executeTaskNextStep(taskId);
      console.info('[AI_TASK_STEP_FINISHED]', {
        taskId,
        taskType: updated.type,
        status: updated.status,
        elapsedMs: Date.now() - stepStartedAt,
      });
      res.json({ task: updated });
    } catch (err) {
      console.error('[AI_TASK_STEP_ROUTE_ERROR]', {
        taskId,
        elapsedMs: Date.now() - stepStartedAt,
        message: err instanceof Error ? err.message.slice(0, 300) : 'Unknown error',
      });
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطأ في تنفيذ خطوة المهمة',
      });
    } finally {
      inFlightSteps.delete(taskId);
    }
  });

  app.post('/api/tasks/:id/cancel', requireAuth, async (req, res) => {
    const taskId = String(req.params.id || '');
    const cachedTask = getTaskById(taskId);
    const runId = String(req.body?.runId || cachedTask?.workflowRunId || '');

    if (runId) {
      try {
        const run = await getRun(runId);
        await run.cancel();
        const task: ServerTask | undefined = cachedTask
          ? { ...cachedTask, status: 'cancelled', error: 'تم إيقاف المهمة بواسطة المستخدم' }
          : undefined;
        if (task) saveTask(task);
        res.json({ task, cancellationScope: 'workflow' });
      } catch (error) {
        res.status(404).json({
          error: error instanceof Error ? error.message : 'تعذر إيقاف المهمة',
        });
      }
      return;
    }

    const task = cancelServerTask(taskId);
    if (!task) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }
    res.json({ task, cancellationScope: 'current-server-instance' });
  });

  app.delete('/api/tasks/:id', requireAuth, (req, res) => {
    const deleted = deleteTask(String(req.params.id || ''));
    res.json({ ok: deleted });
  });

  return app;
}
