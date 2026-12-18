import { createHook, getWritable } from 'workflow';
import {
  executeTaskNextStep,
  type TaskStepInputData,
} from '../server/taskRunner.ts';
import type { ServerTask } from '../server/storage.ts';
import {
  sendPushToSubscription,
  type PushSubscriptionPayload,
} from '../server/push.ts';

interface OcrWorkflowInput {
  taskId: string;
  stepId: string;
  chunkIndex: number;
  chunkCount: number;
  chunkData: string;
  mimeType: string;
}

function isTerminal(status: ServerTask['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

async function publishTaskSnapshot(task: ServerTask): Promise<void> {
  'use step';
  const writer = getWritable<ServerTask>().getWriter();
  try {
    await writer.write(task);
  } finally {
    writer.releaseLock();
  }
}

async function executeAndPublish(
  task: ServerTask,
  input?: TaskStepInputData,
): Promise<ServerTask> {
  'use step';
  const updated = await executeTaskNextStep(task, input);
  const writer = getWritable<ServerTask>().getWriter();
  try {
    await writer.write(updated);
  } finally {
    writer.releaseLock();
  }
  return updated;
}

async function notifyTaskCompletion(
  task: ServerTask,
  subscription?: PushSubscriptionPayload,
): Promise<void> {
  'use step';
  if (!subscription) return;
  const completed = task.status === 'completed';
  await sendPushToSubscription(subscription, {
    title: completed ? 'أمين — اكتملت المهمة' : 'أمين — تعذر إكمال المهمة',
    body: completed
      ? task.title
      : task.error || task.title,
    url: `/?task=${encodeURIComponent(task.id)}`,
    taskId: task.id,
  });
}

/**
 * Each Gemini call is an independent durable step. OCR image bytes arrive
 * through a durable hook one document/page at a time; original files remain
 * in the browser's IndexedDB and are not stored as workflow inputs.
 */
export async function runAminTaskWorkflow(
  initialTask: ServerTask,
  hookToken?: string,
  pushSubscription?: PushSubscriptionPayload,
): Promise<ServerTask> {
  'use workflow';

  let task = initialTask;
  await publishTaskSnapshot(task);

  if (task.type !== 'ocr_batch') {
    while (!isTerminal(task.status)) {
      task = await executeAndPublish(task);
    }
    await notifyTaskCompletion(task, pushSubscription);
    return task;
  }

  const pendingStepIds = task.steps
    .filter((step) => step.status === 'pending')
    .map((step) => step.id);

  if (pendingStepIds.length === 0) {
    while (!isTerminal(task.status)) {
      task = await executeAndPublish(task);
    }
    await notifyTaskCompletion(task, pushSubscription);
    return task;
  }

  if (!hookToken) {
    throw new Error('تعذر إنشاء قناة استكمال ملفات OCR');
  }

  using hook = createHook<OcrWorkflowInput>({ token: hookToken });
  const conflict = await hook.getConflict();
  if (conflict) {
    return (await conflict.returnValue) as ServerTask;
  }

  const acceptedStepIds = new Set<string>();
  const iterator = hook[Symbol.asyncIterator]();

  while (
    acceptedStepIds.size < pendingStepIds.length &&
    !isTerminal(task.status)
  ) {
    const next = await iterator.next();
    if (next.done) break;
    const input = next.value;
    if (input.taskId !== task.id) continue;
    if (!pendingStepIds.includes(input.stepId)) continue;
    if (acceptedStepIds.has(input.stepId)) continue;

    const expectedStepId = pendingStepIds.find(
      (stepId) => !acceptedStepIds.has(stepId),
    );
    if (input.stepId !== expectedStepId) {
      throw new Error('ترتيب ملفات OCR لا يطابق ترتيب المهمة');
    }

    if (
      !Number.isInteger(input.chunkCount) ||
      input.chunkCount < 1 ||
      input.chunkCount > 100 ||
      input.chunkIndex !== 0
    ) {
      throw new Error('بيانات تقسيم صفحة OCR غير صالحة');
    }

    let combinedBase64 = input.chunkData;
    let nextChunkIndex = 1;
    while (nextChunkIndex < input.chunkCount) {
      const chunkResult = await iterator.next();
      if (chunkResult.done) break;
      const chunk = chunkResult.value;
      if (chunk.taskId !== task.id) continue;
      if (chunk.stepId !== input.stepId) {
        if (acceptedStepIds.has(chunk.stepId)) continue;
        throw new Error('وصل جزء OCR من ملف آخر قبل اكتمال الصفحة الحالية');
      }
      if (chunk.chunkCount !== input.chunkCount) {
        throw new Error('عدد أجزاء صفحة OCR غير متطابق');
      }
      if (chunk.chunkIndex < nextChunkIndex) continue;
      if (chunk.chunkIndex !== nextChunkIndex) {
        throw new Error('ترتيب أجزاء صفحة OCR غير صحيح');
      }
      combinedBase64 += chunk.chunkData;
      nextChunkIndex += 1;
    }

    if (nextChunkIndex !== input.chunkCount) {
      throw new Error('لم تصل جميع أجزاء صفحة OCR');
    }

    const stepInput: TaskStepInputData = {
      stepId: input.stepId,
      base64Data: combinedBase64,
      mimeType: input.mimeType,
    };

    while (!isTerminal(task.status)) {
      const currentStep = task.steps.find((step) => step.id === input.stepId);
      if (!currentStep || currentStep.status === 'completed' || currentStep.status === 'failed') {
        break;
      }

      task = await executeAndPublish(task, stepInput);

      const updatedStep = task.steps.find((step) => step.id === input.stepId);
      if (!updatedStep || updatedStep.status !== 'running') {
        break;
      }
    }

    acceptedStepIds.add(input.stepId);
  }

  while (!isTerminal(task.status)) {
    task = await executeAndPublish(task);
  }

  await notifyTaskCompletion(task, pushSubscription);
  return task;
}
