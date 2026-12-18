import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, apiStream } from '../lib/api';
import {
  deleteLocalTask,
  getLocalDocumentFile,
  listLocalTasks,
  saveLocalTask,
} from '../lib/idb';
import { prepareUploadedFiles } from '../lib/docExtract';
import type { ServerTask, ServerTaskType } from '../types';

interface WorkflowStepInput {
  stepId: string;
  base64Data: string;
  mimeType: string;
}

const OCR_INPUT_CHUNK_SIZE = 3_000_000;

async function submitWorkflowOcrInput(
  task: ServerTask,
  input: WorkflowStepInput,
): Promise<void> {
  if (!task.workflowHookToken) {
    throw new Error('لم يستلم التطبيق رمز استكمال مهمة OCR من الخادم');
  }
  if (!input.base64Data) {
    throw new Error('بيانات صفحة OCR فارغة');
  }

  const chunkCount = Math.ceil(input.base64Data.length / OCR_INPUT_CHUNK_SIZE);
  if (chunkCount > 100) {
    throw new Error('حجم صفحة OCR يتجاوز الحد المسموح به لمعالجة الصفحة الواحدة');
  }

  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
    const chunkData = input.base64Data.slice(
      chunkIndex * OCR_INPUT_CHUNK_SIZE,
      (chunkIndex + 1) * OCR_INPUT_CHUNK_SIZE,
    );
    await apiFetch<{ ok: boolean; runId: string; chunkIndex: number }>(
      `/api/tasks/${task.id}/input`,
      {
        method: 'POST',
        body: JSON.stringify({
          hookToken: task.workflowHookToken,
          stepId: input.stepId,
          chunkIndex,
          chunkCount,
          chunkData,
          mimeType: input.mimeType,
        }),
      },
    );
  }
}

function isTerminal(task: ServerTask): boolean {
  return task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled';
}

function mergeWorkflowSnapshot(current: ServerTask, snapshot: ServerTask): ServerTask {
  const oldSteps = new Map(current.steps.map((step) => [step.id, step]));
  return {
    ...snapshot,
    workflowRunId: current.workflowRunId || snapshot.workflowRunId,
    workflowHookToken: current.workflowHookToken || snapshot.workflowHookToken,
    steps: snapshot.steps.map((step) => ({
      ...step,
      inputSubmitted: oldSteps.get(step.id)?.inputSubmitted ?? step.inputSubmitted,
    })),
  };
}

export function useBackgroundTasks(
  authenticated: boolean,
  onNotifyComplete: (title: string, body: string) => Promise<void>,
  vapidEnabled = false,
) {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const steppingIdsRef = useRef<Set<string>>(new Set());
  const startingIdsRef = useRef<Set<string>>(new Set());
  const onNotifyRef = useRef(onNotifyComplete);
  onNotifyRef.current = onNotifyComplete;

  const mergeAndSetTasks = useCallback(async (serverTasks: ServerTask[]) => {
    const localCached = await listLocalTasks();
    const map = new Map<string, ServerTask>();
    for (const localTask of localCached) map.set(localTask.id, localTask);
    for (const serverTask of serverTasks) {
      const previous = map.get(serverTask.id);
      const merged = previous?.workflowRunId
        ? (serverTask.updatedAt > previous.updatedAt
            ? mergeWorkflowSnapshot(previous, serverTask)
            : previous)
        : serverTask;
      map.set(merged.id, merged);
      await saveLocalTask(merged);
    }
    const merged = Array.from(map.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    setTasks(merged);
    return merged;
  }, []);

  const refreshTasks = useCallback(async () => {
    if (!authenticated) return;
    try {
      const data = await apiFetch<{ tasks: ServerTask[] }>('/api/tasks');
      await mergeAndSetTasks(data.tasks || []);
    } catch {
      const localOnly = await listLocalTasks();
      setTasks(localOnly);
    }
  }, [authenticated, mergeAndSetTasks]);

  useEffect(() => {
    if (!authenticated) return;
    listLocalTasks().then((cached) => {
      if (cached.length > 0) setTasks(cached);
    });
    void refreshTasks();
  }, [authenticated, refreshTasks]);

  const updateTaskLocally = useCallback(async (task: ServerTask) => {
    await saveLocalTask(task);
    setTasks((previous) => {
      const others = previous.filter((item) => item.id !== task.id);
      return [task, ...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, []);

  const sendPendingOcrInputs = useCallback(async (initialTask: ServerTask): Promise<ServerTask> => {
    if (
      initialTask.type !== 'ocr_batch' ||
      !initialTask.workflowRunId ||
      !initialTask.workflowHookToken
    ) {
      return initialTask;
    }

    let current = initialTask;
    const preparedByLocalId = new Map<string, Awaited<ReturnType<typeof prepareUploadedFiles>>>();

    const pending = current.steps.filter(
      (step) =>
        !step.inputSubmitted &&
        (step.status === 'pending' || step.status === 'running') &&
        Boolean(step.localFileId),
    );

    for (const step of pending) {
      const localFileId = step.localFileId!;
      const asset = await getLocalDocumentFile(localFileId);
      if (!asset) {
        throw new Error(`الملف الأصلي «${step.documentName || step.label}» غير موجود في التخزين المحلي؛ لم يتم بدء OCR من نسخة مفقودة.`);
      }

      let prepared = preparedByLocalId.get(localFileId);
      if (!prepared) {
        const file = new File([asset.blob], asset.name, {
          type: asset.mimeType,
          lastModified: asset.lastModified,
        });
        prepared = await prepareUploadedFiles([file], [asset.id]);
        preparedByLocalId.set(localFileId, prepared);
      }

      const image = typeof step.pageNumber === 'number'
        ? prepared.visionImages.find((item) => item.pageNumber === step.pageNumber)
        : prepared.visionImages[0];

      if (!image) {
        throw new Error(`تعذر إعادة تجهيز صفحة OCR من الملف «${asset.name}».`);
      }

      const pageBase64 = image.base64Data;
      image.base64Data = '';
      await submitWorkflowOcrInput(current, {
        stepId: step.id,
        base64Data: pageBase64,
        mimeType: image.mimeType,
      });

      current = {
        ...current,
        steps: current.steps.map((item) =>
          item.id === step.id ? { ...item, inputSubmitted: true } : item,
        ),
        updatedAt: new Date().toISOString(),
      };
      await updateTaskLocally(current);
    }

    return current;
  }, [updateTaskLocally]);

  const driveLegacyTask = useCallback(async (initialTask: ServerTask): Promise<ServerTask> => {
    let current = initialTask;
    while (
      current.status === 'queued' ||
      current.status === 'running' ||
      current.status === 'continuing'
    ) {
      let res: { task: ServerTask; busy?: boolean };
      try {
        res = await apiFetch<{ task: ServerTask; busy?: boolean }>(
          `/api/tasks/${current.id}/step`,
          { method: 'POST', body: JSON.stringify({}) },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message.includes('المهمة غير موجودة') || message.includes('(404)')) {
          current = {
            ...current,
            status: 'failed',
            error: 'هذه مهمة قديمة لا تحتوي على معرف Workflow دائم، ولم تعد حالتها متاحة على الخادم. ملفاتك الأصلية ما زالت محفوظة محلياً؛ أعد تشغيل المهمة من الصفحة.',
            updatedAt: new Date().toISOString(),
          };
          await updateTaskLocally(current);
          return current;
        }
        throw error;
      }
      current = res.task;
      await updateTaskLocally(current);

      if (res.busy) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const poll = await apiFetch<{ task: ServerTask }>(`/api/tasks/${current.id}`);
        current = poll.task;
      }
    }
    return current;
  }, [updateTaskLocally]);

  const driveWorkflowTask = useCallback(async (initialTask: ServerTask): Promise<ServerTask> => {
    let current = await sendPendingOcrInputs(initialTask);
    const runId = current.workflowRunId!;
    const streamUrl = `/api/tasks/${current.id}/stream?runId=${encodeURIComponent(runId)}`;

    while (!isTerminal(current)) {
      try {
        const response = await apiStream(streamUrl);
        if (!response.body) throw new Error('تعذر فتح بث تحديثات المهمة');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!isTerminal(current)) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;
            const snapshot = JSON.parse(line) as ServerTask;
            if (snapshot.id !== current.id) continue;
            current = mergeWorkflowSnapshot(current, snapshot);
            await updateTaskLocally(current);
            if (isTerminal(current)) {
              await reader.cancel().catch(() => {});
              break;
            }
          }
        }
      } catch {
        // Reconnect below; Workflow streams resume from the latest durable snapshot.
      }

      if (!isTerminal(current)) {
        try {
          const status = await apiFetch<{
            task?: ServerTask;
            workflowStatus?: string;
            error?: string;
          }>(`/api/tasks/${current.id}?runId=${encodeURIComponent(runId)}`);

          if (status.task) {
            current = mergeWorkflowSnapshot(current, status.task);
          } else if (status.workflowStatus === 'failed') {
            current = { ...current, status: 'failed', error: status.error || 'تعذر إكمال المهمة' };
          } else if (status.workflowStatus === 'cancelled') {
            current = { ...current, status: 'cancelled', error: status.error || 'تم إيقاف المهمة' };
          }
          await updateTaskLocally(current);
        } catch {
          // A transient status request failure must not discard a durable workflow.
        }

        if (!isTerminal(current)) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }
    }

    return current;
  }, [sendPendingOcrInputs, updateTaskLocally]);

  const driveTask = useCallback(async (initialTask: ServerTask): Promise<ServerTask> => {
    const taskId = initialTask.id;
    if (steppingIdsRef.current.has(taskId)) return initialTask;
    steppingIdsRef.current.add(taskId);

    let current = initialTask;
    try {
      current = current.workflowRunId
        ? await driveWorkflowTask(current)
        : await driveLegacyTask(current);

      if (current.status === 'completed' && !current.pushSubscriptionAttached && !notifiedIdsRef.current.has(current.id)) {
        notifiedIdsRef.current.add(current.id);
        await onNotifyRef.current('أمين — اكتملت المهمة', current.title);
      } else if (current.status === 'failed' && !current.pushSubscriptionAttached && !notifiedIdsRef.current.has(current.id)) {
        notifiedIdsRef.current.add(current.id);
        await onNotifyRef.current('أمين — تعذر إكمال المهمة', current.error || current.title);
      }
      return current;
    } finally {
      steppingIdsRef.current.delete(taskId);
    }
  }, [driveLegacyTask, driveWorkflowTask]);

  useEffect(() => {
    if (!authenticated) return;
    const unfinished = tasks.filter(
      (task) =>
        (task.status === 'queued' || task.status === 'running' || task.status === 'continuing') &&
        !steppingIdsRef.current.has(task.id) &&
        !startingIdsRef.current.has(task.id),
    );
    if (unfinished.length > 0) {
      const oldest = unfinished[unfinished.length - 1];
      void driveTask(oldest).catch((error) => {
        console.error('[WORKFLOW_RESUME_ERROR]', error);
      });
    }
  }, [authenticated, tasks, driveTask]);

  const startTask = useCallback(async (params: {
    type: ServerTaskType;
    title: string;
    caseId?: string;
    payload: Record<string, unknown>;
    steps?: Array<{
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
    }>;
  }): Promise<ServerTask> => {
    const taskParams = params;
    let pushSubscription:
      | { endpoint: string; keys: { p256dh: string; auth: string } }
      | undefined;
    try {
      if (vapidEnabled && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        const json = subscription?.toJSON();
        if (json?.endpoint && json.keys?.p256dh && json.keys?.auth) {
          pushSubscription = {
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          };
        }
      }
    } catch {
      // In-app completion notifications remain available when Web Push is unavailable.
    }

    const { task: createdTask } = await apiFetch<{ task: ServerTask }>('/api/tasks/create', {
      method: 'POST',
      body: JSON.stringify({ ...taskParams, pushSubscription }),
    });

    let task = createdTask;
    startingIdsRef.current.add(task.id);
    try {
      await updateTaskLocally(task);

    } finally {
      startingIdsRef.current.delete(task.id);
    }

    return driveTask(task);
  }, [driveTask, updateTaskLocally, vapidEnabled]);

  const cancelTask = useCallback(async (id: string): Promise<ServerTask> => {
    const current = tasks.find((task) => task.id === id) || (await listLocalTasks()).find((task) => task.id === id);
    const data = await apiFetch<{ task?: ServerTask }>(`/api/tasks/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ runId: current?.workflowRunId }),
    });
    const sourceTask = data.task || current;
    if (!sourceTask) {
      throw new Error('تعذر استعادة المهمة بعد الإيقاف');
    }
    const task = {
      ...sourceTask,
      status: 'cancelled' as const,
      workflowRunId: current?.workflowRunId || sourceTask.workflowRunId,
      workflowHookToken: current?.workflowHookToken || sourceTask.workflowHookToken,
    };
    await updateTaskLocally(task);
    return task;
  }, [tasks, updateTaskLocally]);

  const removeTask = useCallback(async (id: string) => {
    await deleteLocalTask(id);
    setTasks((previous) => previous.filter((item) => item.id !== id));
    await apiFetch(`/api/tasks/${id}`, { method: 'DELETE' }).catch(() => {});
    // Original documents are retained in IndexedDB with the case, even when a task is removed.
  }, [tasks]);

  return {
    tasks,
    startTask,
    refreshTasks,
    cancelTask,
    removeTask,
  };
}
