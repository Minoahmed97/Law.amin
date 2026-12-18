async function smokeStep(): Promise<{ ok: true; message: string }> {
  'use step';
  return { ok: true, message: 'workflow-step-executed' };
}

export async function workflowSmokeTest(): Promise<{ ok: true; message: string }> {
  'use workflow';
  return smokeStep();
}
