import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import {
  type Apartment,
  fetchApartment,
  fetchMembers,
  type Member,
} from '@/features/apartments/api';
import { renderWithProviders } from '@/test/render';

import {
  type ExpenseDetail,
  fetchAttachments,
  fetchExpenseDetail,
  recordBillPayment,
} from '../api';
import { ExpenseDetailView } from '../components/expense-detail';
import { RecordPayment } from '../components/record-payment';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  fetchExpenseDetail: jest.fn(),
  fetchAttachments: jest.fn(),
  recordBillPayment: jest.fn(),
}));
jest.mock('@/features/apartments/api', () => ({
  ...jest.requireActual('@/features/apartments/api'),
  fetchApartment: jest.fn(),
  fetchMembers: jest.fn(),
}));
jest.mock('@/features/auth/session-provider', () => ({
  useCurrentUserId: () => '11111111-1111-1111-1111-111111111111',
}));

const APARTMENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const EXPENSE = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const ANAS = '11111111-1111-1111-1111-111111111111';
const ZUBAIR = '22222222-2222-2222-2222-222222222222';
const AJMAL = '33333333-3333-3333-3333-333333333333';

function member(userId: string, displayName: string, leftAt: string | null = null): Member {
  return {
    membershipId: `m-${userId}`,
    userId,
    role: 'member',
    canAddExpense: true,
    joinedAt: '2026-11-01T00:00:00Z',
    leftAt,
    leftReason: leftAt ? 'left' : null,
    hiddenAt: null,
    displayName,
    avatarUrl: null,
  };
}

/** Rs 200 cleaning paid by Anas, split equally between three (SRS 5.1). */
const cleaning: ExpenseDetail = {
  id: EXPENSE,
  apartmentId: APARTMENT,
  title: 'Cleaning',
  description: null,
  categoryId: null,
  categoryName: 'Cleaning',
  categoryDetail: null,
  amountMinor: 20_000,
  currency: 'PKR',
  expenseDate: '2026-11-13',
  dueDate: null,
  paidStatus: 'paid',
  collectorId: null,
  status: 'provisional',
  revision: 1,
  finalizeAfter: '2026-11-20T10:00:00Z',
  finalizedAt: null,
  createdBy: ANAS,
  createdAt: '2026-11-13T10:00:00Z',
  splitMethod: 'equal',
  splits: [
    { userId: ANAS, amountMinor: 6667, basisPoints: null },
    { userId: ZUBAIR, amountMinor: 6667, basisPoints: null },
    { userId: AJMAL, amountMinor: 6666, basisPoints: null },
  ],
  payers: [{ userId: ANAS, amountMinor: 20_000 }],
  history: [
    {
      id: 1,
      actorId: ANAS,
      action: 'created',
      details: { paid: true },
      createdAt: '2026-11-13T10:00:00Z',
    },
  ],
};

const electricity: ExpenseDetail = {
  ...cleaning,
  title: 'Electricity',
  amountMinor: 9000,
  paidStatus: 'unpaid',
  collectorId: null,
  dueDate: '2026-11-20',
  splits: [
    { userId: ANAS, amountMinor: 3000, basisPoints: null },
    { userId: ZUBAIR, amountMinor: 3000, basisPoints: null },
    { userId: AJMAL, amountMinor: 3000, basisPoints: null },
  ],
  payers: [],
  history: [{ ...cleaning.history[0], details: { paid: false } }],
};

const detail = jest.mocked(fetchExpenseDetail);
const members = jest.mocked(fetchMembers);
const recordPayment = jest.mocked(recordBillPayment);

const apartment: Apartment = {
  id: APARTMENT,
  name: 'Flat 4B',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  settlement_day: 1,
  approval_days: 7,
  due_reminder_days: 1,
  settlement_reminder_days: 2,
  location: null,
  show_location: false,
  created_by: ANAS,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchApartment).mockResolvedValue(apartment);
  jest.mocked(fetchAttachments).mockResolvedValue([]);
  members.mockResolvedValue([
    member(ANAS, 'Anas'),
    member(ZUBAIR, 'Zubair'),
    member(AJMAL, 'Ajmal'),
  ]);
});

describe('ExpenseDetailView', () => {
  it('shows the expense, who paid, the split, who owes whom and its history', async () => {
    detail.mockResolvedValue(cleaning);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);

    expect(await screen.findByRole('header', { name: 'Rs 200.00' })).toBeOnTheScreen();
    expect(screen.getAllByText('Rs 200.00')).toHaveLength(2); // the amount, and what Anas paid
    expect(screen.getByText('Provisional')).toBeOnTheScreen();
    expect(screen.getByText(/can object until the end of/)).toBeOnTheScreen();
    expect(screen.getByText('Split equally')).toBeOnTheScreen();
    expect(screen.getByText('Zubair owes you Rs 66.67')).toBeOnTheScreen();
    expect(screen.getByText('Ajmal owes you Rs 66.66')).toBeOnTheScreen();
    expect(screen.getByText('You added this expense')).toBeOnTheScreen();
    expect(await screen.findByText('No receipt attached.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeOnTheScreen();
  });

  it('lets a member record that an unpaid bill was paid', async () => {
    detail.mockResolvedValue(electricity);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    expect(
      await screen.findByText('Nothing until someone records paying this bill.'),
    ).toBeOnTheScreen();
    expect(screen.getByText('Unpaid bill')).toBeOnTheScreen();
    expect(screen.getByText('You added this as an unpaid bill')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Record payment' }));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/apartments/[apartmentId]/expenses/[expenseId]/record-payment',
      params: { apartmentId: APARTMENT, expenseId: EXPENSE },
    });
  });

  it('does not offer a former member to record a payment', async () => {
    detail.mockResolvedValue(electricity);
    members.mockResolvedValue([
      member(ANAS, 'Anas', '2026-11-10T00:00:00Z'),
      member(ZUBAIR, 'Zubair'),
    ]);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);

    expect(await screen.findByText('Electricity')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeOnTheScreen();
  });

  it('keeps the expense on screen offline, says so, and does not let it be voided', async () => {
    detail.mockResolvedValue(cleaning);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);
    expect(await screen.findByRole('header', { name: 'Rs 200.00' })).toBeOnTheScreen();

    await act(async () => onlineManager.setOnline(false));

    expect(screen.getByRole('header', { name: 'Rs 200.00' })).toBeOnTheScreen();
    expect(
      screen.getByText(/^You're offline\. Last updated .+\. Saving needs a connection\.$/),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Void' })).toBeDisabled();

    await act(async () => onlineManager.setOnline(true));
    expect(screen.getByRole('button', { name: 'Void' })).toBeEnabled();
  });

  it('keeps the expense on screen when a refresh fails', async () => {
    detail.mockResolvedValue(cleaning);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);
    expect(await screen.findByRole('header', { name: 'Rs 200.00' })).toBeOnTheScreen();

    detail.mockRejectedValue({ message: 'server error', code: 'XX000' });
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    expect(
      await screen.findByText(/^Could not refresh\. Showing what was loaded/),
    ).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Rs 200.00' })).toBeOnTheScreen();
    expect(screen.queryByText('Could not load this expense.')).not.toBeOnTheScreen();
    focusManager.setFocused(undefined);
  });

  it('explains when the expense cannot be seen', async () => {
    detail.mockResolvedValue(null);
    await renderWithProviders(<ExpenseDetailView apartmentId={APARTMENT} expenseId={EXPENSE} />);

    expect(await screen.findByText(/This expense is not available/)).toBeOnTheScreen();
  });
});

describe('RecordPayment', () => {
  it('records the signed-in member as paying the whole bill and previews the debts', async () => {
    detail.mockResolvedValue(electricity);
    recordPayment.mockResolvedValue(undefined);
    await renderWithProviders(<RecordPayment apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    expect(await screen.findByText('Zubair will owe you Rs 30.00')).toBeOnTheScreen();
    expect(screen.getByText('Ajmal will owe you Rs 30.00')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Record payment' }));

    expect(recordPayment).toHaveBeenCalledWith(EXPENSE, [{ userId: ANAS, amountMinor: 9000 }]);
    expect(router.back).toHaveBeenCalled();
  });

  it('goes back once saved, although the refreshed bill now reads as paid', async () => {
    detail.mockResolvedValue(electricity);
    recordPayment.mockImplementation(async () => {
      detail.mockResolvedValue({ ...electricity, paidStatus: 'paid' });
    });
    await renderWithProviders(<RecordPayment apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    await user.press(await screen.findByRole('button', { name: 'Record payment' }));

    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(screen.queryByText(/already been paid/)).not.toBeOnTheScreen();
  });

  it('refuses several payers who do not cover the bill', async () => {
    detail.mockResolvedValue(electricity);
    await renderWithProviders(<RecordPayment apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    await user.press(await screen.findByRole('button', { name: 'Several people' }));
    await user.type(screen.getByLabelText('You paid, in PKR'), '50');
    await user.press(screen.getByRole('button', { name: 'Record payment' }));

    expect(
      screen.getByText('What people paid must add up to 90.00. It adds up to 50.00.'),
    ).toBeOnTheScreen();
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it('explains when someone else recorded the payment first', async () => {
    detail.mockResolvedValue(electricity);
    recordPayment.mockRejectedValue({ code: 'P0001', message: 'expense_not_unpaid' });
    await renderWithProviders(<RecordPayment apartmentId={APARTMENT} expenseId={EXPENSE} />);
    const user = userEvent.setup();

    await user.press(await screen.findByRole('button', { name: 'Record payment' }));

    expect(await screen.findByText('This bill has already been paid.')).toBeOnTheScreen();
    expect(router.back).not.toHaveBeenCalled();
  });

  it('does not offer to pay a bill that is already paid', async () => {
    detail.mockResolvedValue(cleaning);
    await renderWithProviders(<RecordPayment apartmentId={APARTMENT} expenseId={EXPENSE} />);

    expect(
      await screen.findByText(/already been paid or is no longer available/),
    ).toBeOnTheScreen();
  });
});
