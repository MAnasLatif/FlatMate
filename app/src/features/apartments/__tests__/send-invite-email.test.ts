import { sendInviteEmail } from '../api';

jest.mock('@/lib/auth-client', () => ({ sessionCookie: async () => 'flatmate.session=abc' }));

const APARTMENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

it('sends the address to the apartment, as the signed-in user', async () => {
  fetchMock.mockResolvedValue(reply(200, { sent: true }));

  await sendInviteEmail(APARTMENT, 'friend@example.com');

  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(`https://api.flatmate.test/v1/apartments/${APARTMENT}/invite-emails`);
  expect(init.method).toBe('POST');
  expect(init.headers.cookie).toBe('flatmate.session=abc');
  expect(JSON.parse(init.body)).toEqual({ email: 'friend@example.com' });
});

it("fails with the API's error key", async () => {
  fetchMock.mockResolvedValue(reply(429, { error: 'rate_limited' }));
  await expect(sendInviteEmail(APARTMENT, 'friend@example.com')).rejects.toThrow('rate_limited');
});

it('fails with the status when the answer has no key', async () => {
  fetchMock.mockResolvedValue(reply(502, ''));
  await expect(sendInviteEmail(APARTMENT, 'friend@example.com')).rejects.toThrow('http_502');
});

it('fails with unreachable when the API cannot be reached', async () => {
  fetchMock.mockRejectedValue(new TypeError('Network request failed'));
  await expect(sendInviteEmail(APARTMENT, 'friend@example.com')).rejects.toThrow('unreachable');
});
