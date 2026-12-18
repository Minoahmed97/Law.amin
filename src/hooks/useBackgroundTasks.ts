import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { deleteLocalTask, listLocalTasks, saveLocalTask } from '../lib/idb';
import type { ServerTask, ServerTaskType } from '../types';

export function useBackgroundTasks(
  authenticated: boolean,
  onNotifyComplete: (title: string, body: string) => Promise<void>
) {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const steppingIdsRef = useRef<Set<string>>(new Set());
  const onNotifyRef = useRef(onNotifyComplete);
  onNotifyRef.current = onNotifyComplete;

  const mergeAndSetTasks = useCallback(async (serverTasks: ServerTask[]) => {
    const localCached = await listLocalTasks();
    const map = new Map<string, ServerTask>();
    for (const lt of localCached) map.set(lt.id, lt);
    for (const st of serverTasks) {
      map.set(st.id, st);
      await saveLocalTask(st);
    }
    const merged = Array.from(map.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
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
    // Load local tasks immediately so Refresh never flashes empty
    listLocalTasks().then((cached) => {
      if (cached.length > 0) setTasks(cached);
    });
    void refreshTasks();
  }, [authenticated, refreshTasks]);

  // Sequential task driver: advances active tasks step-by-step (works seamlessly on both Vercel & Express)
  const driveTask = useCallback(
    async (initialTask: ServerTask): Promise<ServerTask> => {
      if (steppingIdsRef.current.has(initialTask.id)) {
        return initialTask;
      }
      steppingIdsRef.current.add(initialTask.id);
      let current = initialTask;

      try {
        while (
          current.status === 'queued' ||
          current.status === 'running' ||
          current.status === 'continuing'
        ) {
          const res = await apiFetch<{ task: ServerTask; busy?: boolean }>(
            `/api/tasks/${current.id}/step`,
            { method: 'POST', body: JSON.stringify({}) }
          );
          current = res.task;
          await saveLocalTask(current);
          setTasks((prev) => {
            const others = prev.filter((t) => t.id !== current.id);
            return [current, ...others].sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt)
            );
          });

          if (res.busy) {
            await new Promise((r) => setTimeout(r, 1500));
            const poll = await apiFetch<{ task: ServerTask }>(`/api/tasks/${current.id}`);
            current = poll.task;
          }
        }

        if (current.status === 'completed' && !notifiedIdsRef.current.has(current.id)) {
          notifiedIdsRef.current.add(current.id);
          await onNotifyRef.current('أمين — اكتملت المهمة', current.title);
        }
        return current;
      } finally {
        steppingIdsRef.current.delete(current.id);
      }
    },
    []
  );

  // Auto-resume any unfinished tasks after a page Refresh!
  useEffect(() => {
    if (!authenticated) return;
    const unfinished = tasks.filter(
      (t) =>
        (t.status === 'queued' || t.status === 'running' || t.status === 'continuing') &&
        !steppingIdsRef.current.has(t.id)
    );
    if (unfinished.length > 0) {
      // Strictly sequential: resume oldest unfinished task one at a time
      const oldest = unfinished[unfinished.length - 1];
      void driveTask(oldest);
    }
  }, [authenticated, tasks, driveTask]);

  const startTask = useCallback(
    async (params: {
      type: ServerTaskType;
      title: string;
      caseId?: string;
      payload: Record<string, unknown>;
      steps?: Array<{
      id: string; label: string; fileId?: string; localFileId?: string; mimeType?: string;
      documentId?: string; documentName?: string; documentKind?: 'image' | 'pdf';
      pageNumber?: number; initialText?: string;
    }>;
    }): Promise<ServerTask> => {
      const { task } = await apiFetch<{ task: ServerTask }>('/api/tasks/create', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      await saveLocalTask(task);
      setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)]);
      return driveTask(task);
    },
    [driveTask]
  );

  const cancelTask = useCallback(async (id: string): Promise<ServerTask> => {
    const data = await apiFetch<{ task: ServerTask }>(`/api/tasks/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    await saveLocalTask(data.task);
    setTasks((prev) => [data.task, ...prev.filter((t) => t.id !== id)]);
    return data.task;
  }, []);

  const removeTask = useCallback(async (id: string) => {
    await deleteLocalTask(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    await apiFetch(`/api/tasks/${id}`, { method: 'DELETE' }).catch(() => {});
  }, []);

  return {
    tasks,
    startTask,
    refreshTasks,
    cancelTask,
    removeTask,
  };
}
