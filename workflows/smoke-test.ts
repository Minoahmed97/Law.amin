import { createHook } from 'workflow';

interface SmokeHookInput {
  index: number;
  value: string;
}

export async function workflowSmokeTest(
  hookToken: string,
): Promise<string> {
  'use workflow';

  using hook = createHook<SmokeHookInput>({ token: hookToken });
  const conflict = await hook.getConflict();
  if (conflict) {
    return (await conflict.returnValue) as string;
  }

  const iterator = hook[Symbol.asyncIterator]();
  let result = '';
  for (let expectedIndex = 0; expectedIndex < 2; expectedIndex += 1) {
    const next = await iterator.next();
    if (next.done) throw new Error('Workflow smoke hook closed unexpectedly');
    if (next.value.index < expectedIndex) {
      expectedIndex -= 1;
      continue;
    }
    if (next.value.index !== expectedIndex) {
      throw new Error('Workflow smoke hook chunks arrived out of order');
    }
    result += next.value.value;
  }

  return result;
}
