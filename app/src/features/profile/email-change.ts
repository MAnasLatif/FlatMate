/** The two addresses that each get a code when the email changes. */
export type EmailChangeSide = 'new' | 'current';

/** One of the two codes was rejected; `side` says which. */
export class EmailChangeCodeError extends Error {
  constructor(
    readonly side: EmailChangeSide,
    readonly cause: unknown,
  ) {
    super(`The code sent to the ${side} email was rejected.`);
    this.name = 'EmailChangeCodeError';
  }
}

type ConfirmBothCodesInput = {
  newEmail: string;
  codes: Record<EmailChangeSide, string>;
  confirm: (newEmail: string, codes: Record<EmailChangeSide, string>) => Promise<void>;
};

/** The API names which code it refused. */
const REJECTED_SIDE: Record<string, EmailChangeSide> = {
  invalid_current_code: 'current',
  invalid_new_code: 'new',
};

/**
 * Confirms both email-change codes together; the change happens only when
 * both are right. A refused code is reported with the side it came from.
 */
export async function confirmBothCodes({
  newEmail,
  codes,
  confirm,
}: ConfirmBothCodesInput): Promise<void> {
  try {
    await confirm(newEmail, codes);
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : '';
    const side = REJECTED_SIDE[code];
    if (side) throw new EmailChangeCodeError(side, error);
    throw error;
  }
}
