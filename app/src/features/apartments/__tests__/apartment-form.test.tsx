import { zodResolver } from '@hookform/resolvers/zod';
import { screen, userEvent } from '@testing-library/react-native';
import { useForm } from 'react-hook-form';

import { api } from '@/lib/api';
import { renderWithProviders } from '@/test/render';

import { createApartment, updateApartmentSettings } from '../api';
import {
  ApartmentFormFields,
  type ApartmentFormInput,
  type ApartmentFormOutput,
} from '../components/apartment-form-fields';
import { apartmentFormSchema } from '../schemas';

jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  api: jest.fn(async () => ({ id: 'flat-id' })),
}));
jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));

const values: ApartmentFormInput = {
  name: 'Flat 4B',
  location: '',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  settlementDay: '1',
  approvalDays: '7',
};

function Form({ mode }: { mode: 'create' | 'settings' }) {
  const form = useForm<ApartmentFormInput, unknown, ApartmentFormOutput>({
    resolver: zodResolver(apartmentFormSchema),
    defaultValues: values,
  });
  return <ApartmentFormFields control={form.control} mode={mode} />;
}

describe('ApartmentFormFields', () => {
  it('creating picks the currency from a list, with no time zone or location switch', async () => {
    await renderWithProviders(<Form mode="create" />);

    expect(screen.getByLabelText('Currency, PKR Pakistani Rupee')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Time zone')).not.toBeOnTheScreen();
    expect(screen.queryByText('Show the location to members')).not.toBeOnTheScreen();
  });

  it('editing shows the same fields, with the currency locked', async () => {
    await renderWithProviders(<Form mode="settings" />);

    expect(screen.getByLabelText('Apartment name')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Time zone')).not.toBeOnTheScreen();
    expect(screen.getByText(/so it cannot be changed/)).toBeOnTheScreen();
    expect(screen.getByLabelText('Currency, PKR Pakistani Rupee')).toBeDisabled();
  });
});

describe('the currency picker', () => {
  it('finds a currency by name, code or symbol and picks it', async () => {
    await renderWithProviders(<Form mode="create" />);
    const user = userEvent.setup();

    await user.press(screen.getByLabelText('Currency, PKR Pakistani Rupee'));
    await user.type(screen.getByLabelText('Search currencies'), 'dirham');
    expect(screen.queryByLabelText('USD US Dollar')).not.toBeOnTheScreen();
    await user.press(screen.getByLabelText('AED United Arab Emirates Dirham'));

    expect(screen.getByLabelText('Currency, AED United Arab Emirates Dirham')).toBeOnTheScreen();
  });

  it('says when nothing matches', async () => {
    await renderWithProviders(<Form mode="create" />);
    const user = userEvent.setup();

    await user.press(screen.getByLabelText('Currency, PKR Pakistani Rupee'));
    await user.type(screen.getByLabelText('Search currencies'), 'zzz');

    expect(screen.getByText(/No currency matches/)).toBeOnTheScreen();
  });
});

describe('the location', () => {
  beforeEach(() => jest.clearAllMocks());

  const input = {
    name: 'Flat 4B',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    settlementDay: 1,
    approvalDays: 7,
  };

  it('is shown to members when one is given', async () => {
    await createApartment({ ...input, location: 'Gulberg' });
    expect(api).toHaveBeenCalledWith('POST', '/v1/apartments', {
      body: expect.objectContaining({ location: 'Gulberg', showLocation: true }),
    });
  });

  it('is not shown when left empty, also when settings are saved', async () => {
    await updateApartmentSettings('flat-id', { ...input, location: null });
    expect(api).toHaveBeenCalledWith('PATCH', '/v1/apartments/flat-id', {
      body: expect.objectContaining({ location: null, showLocation: false }),
    });
  });
});
