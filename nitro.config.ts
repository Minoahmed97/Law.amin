import { defineConfig } from 'nitro';

export default defineConfig({
  serverDir: './server',
  preset: 'vercel',
  vercel: {
    entryFormat: 'node',
    functionRules: {
      '/api/tasks/*/stream': { supportsCancellation: true },
    },
  },
});
