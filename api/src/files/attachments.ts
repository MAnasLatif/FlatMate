import { expenseForMember } from '../expenses/service.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { nowIso } from '../lib/time.ts';
import { commit } from '../lib/write.ts';
import { MAX_IMAGE_BYTES, putImage, readImage } from './storage.ts';

/**
 * Photos attached to records. The client picks the id (a UUID), so a retried
 * upload lands on the same key and registers once. The file is stored before
 * the row, so a row never points at a missing file.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function requireUploadId(uploadId: string) {
  if (!UUID.test(uploadId)) throw new AppError('invalid_upload_id', 400);
}

async function existing(table: string, id: string, parentColumn: string, parentId: string) {
  const row = await db()
    .prepare(`select ${parentColumn} as parent from ${table} where id = ?`)
    .bind(id)
    .first<string>('parent');
  if (row && row !== parentId) throw new AppError('invalid_upload_id', 409);
  return row !== null;
}

/** A receipt photo on an expense, by any current member (FR-04.9). */
export async function addReceipt(
  userId: string,
  expenseId: string,
  uploadId: string,
  request: Request,
) {
  requireUploadId(uploadId);
  const { expense } = await expenseForMember(expenseId, userId);
  if (await existing('expense_attachments', uploadId, 'expense_id', expenseId)) return uploadId;
  const image = await readImage(request, MAX_IMAGE_BYTES);
  const key = `receipts/${expense.apartment_id}/${expenseId}/${uploadId}`;
  await putImage(key, image);
  await commit({
    statements: [
      db()
        .prepare(
          `insert into expense_attachments (id, expense_id, storage_path, content_type, uploaded_by, created_at)
           values (?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
        )
        .bind(uploadId, expenseId, key, image.type, userId, nowIso()),
    ],
    events: [
      {
        apartmentId: expense.apartment_id,
        actorId: userId,
        entityType: 'expense',
        entityId: expenseId,
        action: 'receipt_added',
        details: { attachment_id: uploadId },
      },
    ],
    result: undefined,
  });
  return uploadId;
}

/** Evidence on an open dispute, from either side or an admin (FR-05.5). */
export async function addEvidence(
  userId: string,
  disputeId: string,
  uploadId: string,
  request: Request,
) {
  requireUploadId(uploadId);
  const dispute = await db()
    .prepare(
      `select d.apartment_id, d.expense_id, d.state, d.raised_by, x.created_by, m.role
       from disputes d join expenses x on x.id = d.expense_id
       join apartment_members m on m.apartment_id = d.apartment_id and m.user_id = ? and m.left_at is null
       where d.id = ?`,
    )
    .bind(userId, disputeId)
    .first<{
      apartment_id: string;
      expense_id: string;
      state: string;
      raised_by: string;
      created_by: string;
      role: string;
    }>();
  if (!dispute) throw new AppError('dispute_not_found', 404);
  if (await existing('dispute_attachments', uploadId, 'dispute_id', disputeId)) return uploadId;
  if (
    dispute.state === 'resolved' ||
    !(userId === dispute.raised_by || userId === dispute.created_by || dispute.role === 'admin')
  )
    throw new AppError('not_allowed_to_add_evidence', 403);
  const image = await readImage(request, MAX_IMAGE_BYTES);
  const key = `evidence/${dispute.apartment_id}/${disputeId}/${uploadId}`;
  await putImage(key, image);
  await commit({
    statements: [
      db()
        .prepare(
          `insert into dispute_attachments (id, dispute_id, storage_path, content_type, uploaded_by, created_at)
           values (?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
        )
        .bind(uploadId, disputeId, key, image.type, userId, nowIso()),
    ],
    events: [
      {
        apartmentId: dispute.apartment_id,
        actorId: userId,
        entityType: 'expense',
        entityId: dispute.expense_id,
        action: 'dispute_evidence_added',
        details: { dispute_id: disputeId, attachment_id: uploadId },
      },
    ],
    result: undefined,
  });
  return uploadId;
}

/** Proof of a payment, by its payer (FR-07.2). The recipient is told. */
export async function addProof(
  userId: string,
  paymentId: string,
  uploadId: string,
  request: Request,
) {
  requireUploadId(uploadId);
  const payment = await db()
    .prepare('select apartment_id, payer_id, status from payments where id = ?')
    .bind(paymentId)
    .first<{ apartment_id: string; payer_id: string; status: string }>();
  if (!payment || payment.payer_id !== userId) throw new AppError('payment_not_found', 404);
  if (await existing('payment_attachments', uploadId, 'payment_id', paymentId)) return uploadId;
  if (payment.status === 'void') throw new AppError('payment_void', 409);
  const image = await readImage(request, MAX_IMAGE_BYTES);
  const key = `proofs/${payment.apartment_id}/${paymentId}/${uploadId}`;
  await putImage(key, image);
  await commit({
    statements: [
      db()
        .prepare(
          `insert into payment_attachments (id, payment_id, storage_path, content_type, uploaded_by, created_at)
           values (?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
        )
        .bind(uploadId, paymentId, key, image.type, userId, nowIso()),
    ],
    events: [
      {
        apartmentId: payment.apartment_id,
        actorId: userId,
        entityType: 'payment',
        entityId: paymentId,
        action: 'proof_added',
        details: { attachment_id: uploadId },
      },
    ],
    result: undefined,
  });
  return uploadId;
}
