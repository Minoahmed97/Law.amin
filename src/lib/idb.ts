import type {
  ChatMessage,
  EditorDocumentState,
  LegalCase,
  ServerTask,
  VaultProfile,
  VaultSample,
} from '../types';

const DB_NAME = 'amin_lawyer_local_db';
const DB_VERSION = 3;

const STORES = {
  CASES: 'cases',
  VAULT: 'vault_samples',
  SETTINGS: 'local_settings',
  TASKS: 'cached_tasks',
  CHATS: 'legal_chat_messages',
  LOCAL_FILES: 'local_document_files',
} as const;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.CASES)) {
        db.createObjectStore(STORES.CASES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.VAULT)) {
        db.createObjectStore(STORES.VAULT, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.TASKS)) {
        db.createObjectStore(STORES.TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.CHATS)) {
        db.createObjectStore(STORES.CHATS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.LOCAL_FILES)) {
        db.createObjectStore(STORES.LOCAL_FILES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putInStore<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onerror = () => reject(req.error || new Error('تعذر حفظ البيانات محلياً'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('تعذر إتمام حفظ البيانات محلياً'));
    tx.onabort = () => reject(tx.error || new Error('تم إلغاء حفظ البيانات محلياً'));
  });
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onerror = () => reject(req.error || new Error('تعذر حذف البيانات محلياً'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('تعذر إتمام حذف البيانات محلياً'));
    tx.onabort = () => reject(tx.error || new Error('تم إلغاء حذف البيانات محلياً'));
  });
}

async function getSetting<T>(key: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.SETTINGS, 'readonly');
    const req = tx.objectStore(STORES.SETTINGS).get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; value: T } | undefined;
      resolve(row ? row.value : null);
    };
    req.onerror = () => reject(req.error);
  });
}

async function setSetting<T>(key: string, value: T): Promise<void> {
  await putInStore(STORES.SETTINGS, { key, value });
}

// Cases CRUD
export async function listLocalCases(): Promise<LegalCase[]> {
  const items = await getAllFromStore<LegalCase>(STORES.CASES);
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveLocalCase(legalCase: LegalCase): Promise<void> {
  await putInStore(STORES.CASES, legalCase);
}

export async function deleteLocalCase(id: string): Promise<void> {
  await deleteFromStore(STORES.CASES, id);
}

// Vault Samples & Templates CRUD
export async function listVaultSamples(): Promise<VaultSample[]> {
  const items = await getAllFromStore<VaultSample>(STORES.VAULT);
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveVaultSample(sample: VaultSample): Promise<void> {
  await putInStore(STORES.VAULT, sample);
}

export async function deleteVaultSample(id: string): Promise<void> {
  await deleteFromStore(STORES.VAULT, id);
}

// Style profile & Active Editor / Workspace Persistence
export async function getVaultStyleProfile(): Promise<VaultProfile | null> {
  return getSetting<VaultProfile>('vault_style_profile');
}

export async function saveVaultStyleProfile(profile: VaultProfile): Promise<void> {
  await setSetting('vault_style_profile', profile);
}

export async function getSavedEditorState(): Promise<EditorDocumentState | null> {
  return getSetting<EditorDocumentState>('editor_document_state');
}

export async function saveEditorState(state: EditorDocumentState): Promise<void> {
  await setSetting('editor_document_state', state);
}

export async function getActiveCaseId(): Promise<string | null> {
  return getSetting<string>('active_case_id');
}

export async function setActiveCaseId(id: string | null): Promise<void> {
  await setSetting('active_case_id', id);
}

export async function getWorkspaceDraftState(): Promise<Record<string, unknown> | null> {
  return getSetting<Record<string, unknown>>('workspace_draft_state');
}

export async function saveWorkspaceDraftState(state: Record<string, unknown>): Promise<void> {
  await setSetting('workspace_draft_state', state);
}

// Local Tasks Cache (survives Refresh & serverless cold starts)
export async function listLocalTasks(): Promise<ServerTask[]> {
  const items = await getAllFromStore<ServerTask>(STORES.TASKS);
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveLocalTask(task: ServerTask): Promise<void> {
  await putInStore(STORES.TASKS, task);
}

export async function deleteLocalTask(id: string): Promise<void> {
  await deleteFromStore(STORES.TASKS, id);
}


// Legal result chat history (IndexedDB, not localStorage)
export async function getLocalChatMessages(key: string): Promise<ChatMessage[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.CHATS, 'readonly');
    const req = tx.objectStore(STORES.CHATS).get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; messages: ChatMessage[] } | undefined;
      resolve(Array.isArray(row?.messages) ? row.messages : []);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalChatMessages(key: string, messages: ChatMessage[]): Promise<void> {
  await putInStore(STORES.CHATS, { key, messages });
}


/**
 * Original user files are stored on the user's device before extraction or upload.
 * Blob is structured-cloned by IndexedDB; file contents never enter localStorage.
 */
export interface LocalDocumentFile {
  id: string;
  caseId: string;
  name: string;
  mimeType: string;
  size: number;
  lastModified: number;
  order: number;
  createdAt: string;
  blob: Blob;
}

export async function saveLocalDocumentFiles(
  caseId: string,
  files: FileList | File[],
): Promise<LocalDocumentFile[]> {
  const list = Array.from(files);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.LOCAL_FILES, 'readwrite');
    const store = tx.objectStore(STORES.LOCAL_FILES);
    let saved: LocalDocumentFile[] = [];
    const existingRequest = store.getAll();
    existingRequest.onsuccess = () => {
      const existing = existingRequest.result as LocalDocumentFile[];
      const nextOrder =
        existing
          .filter((item) => item.caseId === caseId)
          .reduce((max, item) => Math.max(max, item.order), -1) + 1;
      const createdAt = new Date().toISOString();
      saved = list.map((file, index) => ({
        id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 10)}_${index}`,
        caseId,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        lastModified: file.lastModified,
        order: nextOrder + index,
        createdAt,
        blob: file.slice(0, file.size, file.type || 'application/octet-stream'),
      }));
      for (const item of saved) store.put(item);
    };
    existingRequest.onerror = () => reject(existingRequest.error || new Error('تعذر قراءة ترتيب الملفات المحفوظة'));
    tx.oncomplete = () => resolve(saved);
    tx.onerror = () => reject(tx.error || new Error('تعذر حفظ الملفات محلياً'));
    tx.onabort = () => reject(tx.error || new Error('تم إلغاء حفظ الملفات محلياً'));
  });
}

export async function listLocalDocumentFiles(caseId: string): Promise<LocalDocumentFile[]> {
  const items = await getAllFromStore<LocalDocumentFile>(STORES.LOCAL_FILES);
  return items
    .filter((item) => item.caseId === caseId)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

export async function getLocalDocumentFile(id: string): Promise<LocalDocumentFile | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.LOCAL_FILES, 'readonly');
    const req = tx.objectStore(STORES.LOCAL_FILES).get(id);
    req.onsuccess = () => resolve((req.result as LocalDocumentFile | undefined) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalDocumentFile(id: string): Promise<void> {
  await deleteFromStore(STORES.LOCAL_FILES, id);
}
