import { Hono } from 'hono';

import { router } from '../http/app.ts';
import { addEvidence, addProof, addReceipt } from './attachments.ts';
import { serveFile } from './storage.ts';

/** Photo uploads; the body is the image itself. Mounted at /v1. */
export const uploadRoutes = router()
  .put('/expenses/:expenseId/receipts/:uploadId', async (c) =>
    c.json({
      id: await addReceipt(
        c.var.user.id,
        c.req.param('expenseId'),
        c.req.param('uploadId'),
        c.req.raw,
      ),
    }),
  )
  .put('/disputes/:disputeId/evidence/:uploadId', async (c) =>
    c.json({
      id: await addEvidence(
        c.var.user.id,
        c.req.param('disputeId'),
        c.req.param('uploadId'),
        c.req.raw,
      ),
    }),
  )
  .put('/payments/:paymentId/proofs/:uploadId', async (c) =>
    c.json({
      id: await addProof(
        c.var.user.id,
        c.req.param('paymentId'),
        c.req.param('uploadId'),
        c.req.raw,
      ),
    }),
  );

/** Signed links to private files; the signature is the access check. Mounted at /files. */
export const fileRoutes = new Hono().get('/*', (c) =>
  serveFile(c.req.raw, decodeURIComponent(c.req.path.slice('/files/'.length))),
);
