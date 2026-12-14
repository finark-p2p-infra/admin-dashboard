/** Gross minimum per currency, expressed in ten-thousandths. */
export const MINIMUM_MATCH_UNITS = 100n;

/** Parse a new offer or exchange input into exact four-place units. Return null outside the permitted range. */
export function matchAmountUnits(value: unknown): bigint | null {
  const match = typeof value === 'string' && /^(\d{1,15})(?:\.(\d{1,4}))?$/.exec(value);
  if (!match) return null;
  const amount = BigInt(match[1]) * 10_000n + BigInt((match[2] ?? '').padEnd(4, '0'));
  return amount >= MINIMUM_MATCH_UNITS ? amount : null;
}
