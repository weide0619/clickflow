import type { PortalFaults } from './types';

export const DEFAULT_FAULTS: PortalFaults = {
  dropResponseAfterWriteAtKey: null,
  failBeforeWriteAtKey: null,
  domVariant: false,
  invoiceFailPage: null,
};

/**
 * Normalizes untrusted fault configuration from API requests or tests.
 * Unknown keys are ignored; wrong types are rejected.
 */
export function normalizeFaults(input: unknown): PortalFaults {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const optionalString = (value: unknown, field: string): string | null => {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') throw new Error(`${field} must be a string or null`);
    return value.trim() || null;
  };
  const optionalPage = (value: unknown): number | null => {
    if (value == null || value === '') return null;
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 50) {
      throw new Error('invoiceFailPage must be an integer between 1 and 50');
    }
    return num;
  };
  if (raw.domVariant !== undefined && typeof raw.domVariant !== 'boolean') {
    throw new Error('domVariant must be a boolean');
  }

  return {
    dropResponseAfterWriteAtKey: optionalString(raw.dropResponseAfterWriteAtKey, 'dropResponseAfterWriteAtKey'),
    failBeforeWriteAtKey: optionalString(raw.failBeforeWriteAtKey, 'failBeforeWriteAtKey'),
    domVariant: raw.domVariant === true,
    invoiceFailPage: optionalPage(raw.invoiceFailPage),
  };
}

export function hasAnyFault(faults: PortalFaults): boolean {
  return Boolean(
    faults.dropResponseAfterWriteAtKey ||
      faults.failBeforeWriteAtKey ||
      faults.invoiceFailPage ||
      faults.domVariant,
  );
}
