import { screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';

import { renderWithProviders } from '@/test/render';

import { PrivateImageView } from '@/components/private-image';

import { fetchAttachments } from '../api';
import { ExpenseReceipts } from '../components/expense-receipts';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  fetchAttachments: jest.fn(),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));

const APARTMENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const EXPENSE = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const URL = `https://api.flatmate.test/files/receipts/${APARTMENT}/${EXPENSE}/photo?exp=1&sig=x`;

const attachments = jest.mocked(fetchAttachments);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('ExpenseReceipts', () => {
  it('says when an expense has no receipt', async () => {
    attachments.mockResolvedValue([]);
    await renderWithProviders(<ExpenseReceipts apartmentId={APARTMENT} expenseId={EXPENSE} />);

    expect(await screen.findByText('No receipt attached.')).toBeOnTheScreen();
  });

  it('opens a receipt in the viewer', async () => {
    attachments.mockResolvedValue([{ id: '1', url: URL, createdAt: '2026-11-13T09:00:00Z' }]);
    await renderWithProviders(<ExpenseReceipts apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    await user.press(await screen.findByRole('button', { name: 'Open receipt 1' }));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/apartments/[apartmentId]/photo',
      params: { apartmentId: APARTMENT, url: URL },
    });
  });

  it('offers a retry when the receipts cannot be loaded', async () => {
    attachments.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([]);
    await renderWithProviders(<ExpenseReceipts apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    expect(await screen.findByText('Could not load the receipts.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /Tap to try again/ }));

    expect(await screen.findByText('No receipt attached.')).toBeOnTheScreen();
  });
});

describe('PrivateImageView', () => {
  it('shows a private photo through its signed link', async () => {
    await renderWithProviders(<PrivateImageView url={URL} />);

    expect(await screen.findByLabelText('Photo')).toBeOnTheScreen();
  });
});
