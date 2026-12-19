import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface UploadedFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'pdf_page' | 'pdf_text' | 'word';
  createdAt: string;
}

export interface TaskStepItem {
  id: string;
  label: string;
  fileId?: string;
  localFileId?: string;
  inputSubmitted?: boolean;
  mimeType?: string;
  documentId?: string;
  documentName?: string;
  documentKind?: 'image' | 'pdf';
  pageNumber?: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  extractedText?: string;
  error?: string;
}

export type ServerTaskType =
  | 'ocr_batch'
  | 'refutation'
  | 'drafting'
  | 'style_analysis'
  | 'case_summary'
  | 'legal_qualification'
  | 'draft_review'
  | 'chat_action';

export type ServerTaskStatus = 'queued' | 'running' | 'continuing' | 'completed' | 'failed' | 'cancelled';

export interface ServerTask {
  id: string;
  type: ServerTaskType;
  status: ServerTaskStatus;
  title: string;
  caseId?: string;
  payload: Record<string, unknown>;
  steps: TaskStepItem[];
  currentStepIndex: number;
  partialText: string;
  continuationCount: number;
  result?: Record<string, unknown>;
  error?: string;
  createdAt: string;
  updatedAt: string;
  workflowRunId?: string;
  workflowHookToken?: string;
  pushSubscriptionAttached?: boolean;
}

export interface AdminClaimRecord {
  username: string;
  salt: string;
  passwordHash: string;
  claimedAt: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: string;
}

const IS_VERCEL_RUNTIME = process.env.VERCEL === '1';

// Vercel Workflow owns durable execution state. User documents and task history
// stay in browser IndexedDB; /tmp is only a local-development fallback.
const BASE_DATA_DIR = path.resolve(process.cwd(), 'data');

const FILES_DIR = path.resolve(BASE_DATA_DIR, 'files');
const TASKS_FILE = path.resolve(BASE_DATA_DIR, 'tasks.json');
const FILES_META_FILE = path.resolve(BASE_DATA_DIR, 'files-meta.json');
const ADMIN_CLAIM_FILE = path.resolve(BASE_DATA_DIR, 'admin-claim.json');
const PUSH_SUBS_FILE = path.resolve(BASE_DATA_DIR, 'push-subscriptions.json');

function ensureStorageDirs() {
  if (!fs.existsSync(BASE_DATA_DIR)) {
    fs.mkdirSync(BASE_DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(FILES_DIR)) {
    fs.mkdirSync(FILES_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  ensureStorageDirs();
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown) {
  ensureStorageDirs();
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function assertSafeFileId(fileId: string): string {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(fileId)) {
    throw new Error('معرف الملف غير صالح');
  }
  const resolved = path.resolve(FILES_DIR, `${fileId}.bin`);
  if (!resolved.startsWith(FILES_DIR + path.sep)) {
    throw new Error('مسار غير مسموح به');
  }
  return resolved;
}

export function saveUploadedFile(params: {
  name: string;
  mimeType: string;
  kind: UploadedFileRecord['kind'];
  base64Data: string;
}): UploadedFileRecord {
  if (IS_VERCEL_RUNTIME) {
    throw new Error('يتم حفظ الملفات الأصلية محلياً على جهاز المستخدم؛ لا يُسمح بتخزينها في ملفات الخادم المؤقتة.');
  }
  ensureStorageDirs();
  const id = `f_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
  const cleanBase64 = params.base64Data.includes(',')
    ? params.base64Data.split(',')[1]
    : params.base64Data;
  const buffer = Buffer.from(cleanBase64, 'base64');
  const filePath = assertSafeFileId(id);
  fs.writeFileSync(filePath, buffer);

  const record: UploadedFileRecord = {
    id,
    name: params.name.slice(0, 200),
    mimeType: params.mimeType,
    size: buffer.length,
    kind: params.kind,
    createdAt: new Date().toISOString(),
  };

  const metas = readJsonFile<Record<string, UploadedFileRecord>>(FILES_META_FILE, {});
  metas[id] = record;
  writeJsonAtomic(FILES_META_FILE, metas);
  return record;
}

export function getUploadedFile(fileId: string): {
  meta: UploadedFileRecord;
  buffer: Buffer;
} | null {
  if (IS_VERCEL_RUNTIME) return null;
  const metas = readJsonFile<Record<string, UploadedFileRecord>>(FILES_META_FILE, {});
  const meta = metas[fileId];
  if (!meta) return null;
  const filePath = assertSafeFileId(fileId);
  if (!fs.existsSync(filePath)) return null;
  const buffer = fs.readFileSync(filePath);
  return { meta, buffer };
}

export function listTasks(): ServerTask[] {
  if (IS_VERCEL_RUNTIME) return [];
  const tasks = readJsonFile<ServerTask[]>(TASKS_FILE, []);
  return tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getTaskById(id: string): ServerTask | null {
  if (IS_VERCEL_RUNTIME) return null;
  const tasks = readJsonFile<ServerTask[]>(TASKS_FILE, []);
  return tasks.find((t) => t.id === id) || null;
}

export function saveTask(task: ServerTask): ServerTask {
  task.updatedAt = new Date().toISOString();
  if (IS_VERCEL_RUNTIME) return task;
  const tasks = readJsonFile<ServerTask[]>(TASKS_FILE, []);
  const idx = tasks.findIndex((t) => t.id === task.id);
  if (idx >= 0) {
    tasks[idx] = task;
  } else {
    tasks.unshift(task);
  }
  // Retain latest 100 tasks locally to avoid unbounded disk growth
  writeJsonAtomic(TASKS_FILE, tasks.slice(0, 100));
  return task;
}

export function deleteTask(id: string): boolean {
  if (IS_VERCEL_RUNTIME) return false;
  const tasks = readJsonFile<ServerTask[]>(TASKS_FILE, []);
  const filtered = tasks.filter((t) => t.id !== id);
  if (filtered.length === tasks.length) return false;
  writeJsonAtomic(TASKS_FILE, filtered);
  return true;
}

export function getClaimedAdmin(): AdminClaimRecord | null {
  if (IS_VERCEL_RUNTIME) return null;
  return readJsonFile<AdminClaimRecord | null>(ADMIN_CLAIM_FILE, null);
}

export function saveClaimedAdmin(record: AdminClaimRecord): void {
  if (IS_VERCEL_RUNTIME) {
    throw new Error('بيانات المدير يجب ضبطها كمتغيرات بيئة ثابتة على Vercel.');
  }
  writeJsonAtomic(ADMIN_CLAIM_FILE, record);
}

export function listPushSubscriptions(): PushSubscriptionRecord[] {
  if (IS_VERCEL_RUNTIME) return [];
  return readJsonFile<PushSubscriptionRecord[]>(PUSH_SUBS_FILE, []);
}

export function addPushSubscription(sub: PushSubscriptionRecord): void {
  if (IS_VERCEL_RUNTIME) return;
  const list = listPushSubscriptions().filter((s) => s.endpoint !== sub.endpoint);
  list.push(sub);
  writeJsonAtomic(PUSH_SUBS_FILE, list);
}

export function removePushSubscription(endpoint: string): void {
  if (IS_VERCEL_RUNTIME) return;
  const list = listPushSubscriptions().filter((s) => s.endpoint !== endpoint);
  writeJsonAtomic(PUSH_SUBS_FILE, list);
}
