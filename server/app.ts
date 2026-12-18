import express from 'express';
import cookieParser from 'cookie-parser';
import {
  claimFirstRunAdmin,
  clearSessionCookie,
  getAuthStatus,
  issueUserSession,
  requireAuth,
  verifyLoginCredentials,
} from './auth.ts';
import {
  getExecutionConfig,
  getGeneralKeys,
  getGeneralModels,
  getVapidConfig,
  getVisionKeys,
  getVisionModels,
} from './env.ts';
import { sendPushToAll } from './push.ts';
import { runGeminiConnectionDiagnostics } from './gemini.ts';
import {
  addPushSubscription,
  deleteTask,
  getTaskById,
  getUploadedFile,
  listTasks,
  removePushSubscription,
  saveUploadedFile,
  type ServerTaskType,
} from './storage.ts';
import {
  cancelServerTask,
  createServerTask,
  executeTaskNextStep,
  kickBackgroundWorker,
} from './taskRunner.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Authentication Routes
  app.get('/api/auth/status', (req, res) => {
    res.json(getAuthStatus(req));
  });

  app.post('/api/auth/login', (req, res) => {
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

  app.post('/api/push/test', requireAuth, async (_req, res) => {
    const result = await sendPushToAll({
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

  app.get('/api/tasks/:id', requireAuth, (req, res) => {
    const task = getTaskById(String(req.params.id || ''));
    if (!task) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }
    res.json({ task });
  });

  app.post('/api/tasks/create', requireAuth, (req, res) => {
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
    kickBackgroundWorker();
    res.json({ task });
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

  app.post('/api/tasks/:id/cancel', requireAuth, (req, res) => {
    const taskId = String(req.params.id || '');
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
