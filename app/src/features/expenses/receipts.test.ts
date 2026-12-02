import { ApiError } from '@/lib/api';
import type { PickedImage } from '@/lib/private-images';

import { uploadReceipt } from './api';
import { receiptUploadErrorMessage } from './errors';

jest.mock('@/lib/auth-client', () => ({ sessionCookie: async () => 'flatmate.session=abc' }));

const EXPENSE = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const receipt: PickedImage = {
  id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
  uri: 'file:///receipt.jpg',
  mimeType: 'image/jpeg',
};
const photo = { size: 4 } as Blob;

const realFetch = globalThis.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

/** The first call reads the picked file; the second is the upload to the API. */
function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({ blob: async () => photo }).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  });
}

describe('uploadReceipt', () => {
  it('sends the photo to the expense, named by its id, with its type', async () => {
    respond(200, { id: receipt.id });

    await uploadReceipt(EXPENSE, receipt);

    expect(fetchMock.mock.calls[0][0]).toBe('file:///receipt.jpg');
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(`https://api.flatmate.test/v1/expenses/${EXPENSE}/receipts/${receipt.id}`);
    expect(init.method).toBe('PUT');
    expect(init.headers['content-type']).toBe('image/jpeg');
    expect(init.body).toBe(photo);
  });

  it('fails with the reason the API gives', async () => {
    respond(413, { error: 'file_too_large' });
    await expect(uploadReceipt(EXPENSE, receipt)).rejects.toEqual(
      new ApiError('file_too_large', 413),
    );
  });
});

describe('receiptUploadErrorMessage', () => {
  it('explains the size and type limits', () => {
    expect(receiptUploadErrorMessage(new ApiError('file_too_large', 413))).toMatch(/under 10 MB/);
    expect(receiptUploadErrorMessage(new ApiError('unsupported_file_type', 415))).toMatch(
      /JPEG, PNG or WebP/,
    );
  });

  it('explains refusals without exposing them', () => {
    expect(receiptUploadErrorMessage(new ApiError('expense_not_found', 404))).toBe(
      'This expense no longer exists.',
    );
    expect(receiptUploadErrorMessage({ status: 500, message: 'internal detail' })).toBe(
      'Could not upload the receipt. Please try again.',
    );
  });
});
