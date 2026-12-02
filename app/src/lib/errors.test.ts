import { httpStatusOf, isRetryableError, userErrorMessage } from './errors';

describe('userErrorMessage', () => {
  it('reports a failed request as a connection problem', () => {
    expect(userErrorMessage(new TypeError('Network request failed'), 'Could not save.')).toMatch(
      /check your connection/i,
    );
    expect(userErrorMessage({ message: 'TypeError: Failed to fetch' }, 'Could not save.')).toMatch(
      /check your connection/i,
    );
  });

  it('uses the caller fallback instead of the server message', () => {
    const serverError = { message: 'duplicate key value violates unique constraint "x_pkey"' };
    expect(userErrorMessage(serverError, 'Could not save your name.')).toBe(
      'Could not save your name.',
    );
    expect(userErrorMessage(undefined, 'Could not save.')).toBe('Could not save.');
  });

  it('explains a known error key raised by a database function', () => {
    const error = { message: 'last_admin', code: 'P0001' };
    expect(
      userErrorMessage(error, 'Could not change the role.', {
        last_admin: 'Make someone else an admin first.',
      }),
    ).toBe('Make someone else an admin first.');
  });

  it('explains a known API error code', () => {
    const error = { message: 'already_exists', code: 'already_exists', status: 409 };
    expect(
      userErrorMessage(error, 'Could not add the category.', {
        already_exists: 'A category with this name already exists.',
      }),
    ).toBe('A category with this name already exists.');
  });
});

describe('httpStatusOf', () => {
  it('reads the HTTP status of a refused request', () => {
    expect(httpStatusOf({ status: 415 })).toBe(415);
  });

  it('returns nothing for errors without a status', () => {
    expect(httpStatusOf(new Error('boom'))).toBeUndefined();
    expect(httpStatusOf(null)).toBeUndefined();
  });
});

describe('isRetryableError', () => {
  it('retries a failed connection', () => {
    expect(isRetryableError({ message: 'TypeError: Network request failed', code: '' })).toBe(true);
  });

  it('does not retry an answer the server will give again', () => {
    expect(isRetryableError({ message: 'not_admin', code: 'not_admin', status: 403 })).toBe(false);
    expect(isRetryableError({ message: 'period_closed', code: 'period_closed', status: 409 })).toBe(
      false,
    );
  });

  it('retries a write that lost a race, and server failures', () => {
    expect(
      isRetryableError({ message: 'conflict_retry', code: 'conflict_retry', status: 409 }),
    ).toBe(true);
    expect(isRetryableError({ message: 'internal', code: 'internal', status: 500 })).toBe(true);
    expect(isRetryableError({ message: 'http_503', code: 'http_503', status: 503 })).toBe(true);
  });

  it('retries timeouts and rate limits', () => {
    expect(isRetryableError({ message: 'http_429', code: 'http_429', status: 429 })).toBe(true);
    expect(isRetryableError({ message: 'http_408', code: 'http_408', status: 408 })).toBe(true);
  });

  it('retries failures it knows nothing about', () => {
    expect(isRetryableError(new Error('boom'))).toBe(true);
  });
});
