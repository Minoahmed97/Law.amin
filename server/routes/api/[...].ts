import { defineEventHandler } from 'nitro/h3';
import { createApp } from '../../app.ts';

const expressApp = createApp();

/**
 * Keep the existing Express API handlers intact while Nitro owns the Vercel
 * runtime and Workflow SDK endpoints.
 */
export default defineEventHandler((event) => {
  const node = event.node;
  if (!node?.req || !node.res) {
    throw new Error('Nitro Node request/response context is unavailable');
  }
  const req = node.req;
  const res = node.res;
  const dispatchExpress = expressApp as unknown as (
    request: typeof req,
    response: typeof res,
    next: (error?: Error) => void,
  ) => void;

  return new Promise<void>((resolve, reject) => {
    const finish = () => resolve();
    res.once('finish', finish);
    res.once('close', finish);

    dispatchExpress(req, res, (error?: Error) => {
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
