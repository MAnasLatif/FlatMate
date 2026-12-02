import { z } from 'zod';

/** Shared request shapes. Amounts are integer minor units. */

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().startsWith(value),
    'invalid_date',
  );

export const id = z.string().min(1).max(64);

export const minor = z.number().int().min(0).max(1_000_000_000_000);

export const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => v ?? null);

export const page = z.coerce.number().int().min(0).max(10_000).default(0);
