import { defineEventHandler } from 'nitro/h3';
import { createApp } from '../../app.ts';

const expressApp = createApp();

/**
 * Keep the existing Express API handlers intact while Nitro owns the Vercel
 * runtime and Workflow SDK endpoints.
 */
export default defineEventHandler((event) => {
  const req = event.node.req;
  const res = event.node.res;

  return new Promise<void>((resolve, reject) => {
    const finish = () => resolve();
    res.once('finish', finish);
    res.once('close', finish);

    expressApp.handle(req, res, (error?: Error) => {
      if (error) {
        res.off('finish', finish);
        res.off('close', finish);
        reject(error);
        return;
      }

      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 404;
        res.end();
      }
      resolve();
    });
  });
});
