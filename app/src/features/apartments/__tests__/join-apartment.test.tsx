import { fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';

import { renderWithProviders } from '@/test/render';

import { joinApartment } from '../api';
import { JoinApartment } from '../components/join-apartment';

const FLAT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn() }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock('@/features/auth/session-provider', () => ({
  useCurrentUserId: () => '11111111-1111-1111-1111-111111111111',
}));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  joinApartment: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

async function enterCode(code: string) {
  await renderWithProviders(<JoinApartment />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Join code'), code);
  await user.press(screen.getByRole('button', { name: 'Join' }));
}

describe('JoinApartment', () => {
  it('sends the code, written any way, and opens an apartment the user already belongs to', async () => {
    jest.mocked(joinApartment).mockResolvedValue({ status: 'already_member', apartmentId: FLAT });

    await enterCode('7kq2 m9xd');

    expect(jest.mocked(joinApartment).mock.calls[0][0]).toBe('7KQ2M9XD');
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/apartments/[apartmentId]',
      params: { apartmentId: FLAT },
    });
  });

  it('says how to fix a code that does not work', async () => {
    jest.mocked(joinApartment).mockResolvedValue({ status: 'invalid_code' });

    await enterCode('7KQ2-M9XD');

    expect(await screen.findByText(/This code does not work/)).toBeOnTheScreen();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('checks the code length before sending it', async () => {
    await enterCode('7KQ2');

    expect(await screen.findByText(/A join code has 8 letters and digits/)).toBeOnTheScreen();
    expect(joinApartment).not.toHaveBeenCalled();
  });
});

describe('JoinApartment errors', () => {
  it('turns red only after Join is pressed, and clears when the field is left', async () => {
    await renderWithProviders(<JoinApartment />);
    const user = userEvent.setup();
    const field = screen.getByLabelText('Join code');

    await user.type(field, '7K');
    expect(screen.queryByText(/A join code has 8 letters/)).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText(/A join code has 8 letters/)).toBeOnTheScreen();

    fireEvent(field, 'endEditing');
    await waitFor(() =>
      expect(screen.queryByText(/A join code has 8 letters/)).not.toBeOnTheScreen(),
    );
  });
});

describe('JoinApartment paste', () => {
  it('pastes the code from the clipboard and joins with it', async () => {
    jest.mocked(Clipboard.getStringAsync).mockResolvedValue('  7kq2-m9xd \n');
    jest.mocked(joinApartment).mockResolvedValue({ status: 'already_member', apartmentId: FLAT });
    await renderWithProviders(<JoinApartment />);
    const user = userEvent.setup();

    expect(screen.queryByRole('button', { name: 'Paste join code' })).not.toBeOnTheScreen();
    fireEvent(screen.getByLabelText('Join code'), 'focus');
    await user.press(await screen.findByRole('button', { name: 'Paste join code' }));
    expect(screen.getByLabelText('Join code')).toHaveDisplayValue('7kq2-m9xd');

    await user.press(screen.getByRole('button', { name: 'Join' }));
    expect(jest.mocked(joinApartment).mock.calls[0][0]).toBe('7KQ2M9XD');
  });

  it('hides Paste once the field is left', async () => {
    await renderWithProviders(<JoinApartment />);
    const field = screen.getByLabelText('Join code');

    fireEvent(field, 'focus');
    expect(await screen.findByRole('button', { name: 'Paste join code' })).toBeOnTheScreen();
    fireEvent(field, 'endEditing');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Paste join code' })).not.toBeOnTheScreen(),
    );
  });
});
