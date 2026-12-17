/** Active Wallet currency codes and the exact count of allowed fractional digits for new amounts. */
export type MinorUnits = Readonly<Record<string, number>>;

/** Gross minimum per currency, expressed in ten-thousandths. */
export const MINIMUM_MATCH_UNITS = 100n;

/** Restrict Wallet metadata to exact integer scales supported by the shared amount column. */
export function isCurrencyScale(scale: unknown): scale is number {
  return typeof scale === 'number' && Number.isInteger(scale) && scale >= 0 && scale <= 4;
}

/** Return nonnegative units at the given scale, or null if the input would overflow or need rounding. */
export function decimalUnits(value: unknown, scale: number, wholeDigits: number): bigint | null {
  const match = typeof value === 'string' && /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || !Number.isInteger(scale) || scale < 0 || scale > 6) return null;
  const whole = match[1].replace(/^0+/, '') || '0';
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  if (whole.length > wholeDigits || fraction.length > scale) return null;
  return BigInt(whole + fraction.padEnd(scale, '0'));
}

/** Validate a new principal at its currency scale and return ten-thousandths for exact offer comparisons. */
export function matchAmountUnits(value: unknown, scale: number | undefined): bigint | null {
  if (!isCurrencyScale(scale)) return null;
  const units = decimalUnits(value, scale, 15);
  if (units === null) return null;
  const amount = units * 10n ** BigInt(4 - scale);
  return amount >= MINIMUM_MATCH_UNITS ? amount : null;
}

/** Explain the effective lower bound without suggesting a fractional amount for a whole-unit currency. */
export function amountHint(currency: string, scale: number | undefined): string {
  if (!isCurrencyScale(scale)) return currency ? 'Currency precision is unavailable.' : 'Choose a currency first.';
  if (scale === 0) return 'Enter at least 1 ' + currency + ' using up to 15 whole digits.';
  const places = scale === 1 ? 'one decimal place' : scale + ' decimal places';
  return 'Enter at least ' + (scale === 1 ? '0.1' : '0.01') + ' ' + currency + ' with up to 15 whole digits and ' + places + '.';
}

/** Compare a confirmation or receipt to its original NUMERIC(19,4) terms, independent of current activation. */
export function sameStoredAmount(original: string, supplied: unknown): boolean {
  const units = decimalUnits(original, 4, 15);
  return units !== null && units === decimalUnits(supplied, 4, 15);
}

/** Check a service-reported funding split exactly. Never derive a missing amount or apply a fee rule. */
export function validIncludedAmounts(gross: unknown, fee: unknown, net: unknown): boolean {
  const total = decimalUnits(gross, 4, 15), charge = decimalUnits(fee, 4, 15), receipt = decimalUnits(net, 4, 15);
  return total !== null && charge !== null && receipt !== null && receipt > 0n && total === charge + receipt;
}

/** Format only for display. Keep all significant digits of historical amounts and preserve unknown terms verbatim. */
export function displayAmount(value: string, scale: number | undefined): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || !isCurrencyScale(scale)) return value;
  const fraction = (match[2] ?? '').replace(/0+$/, '').padEnd(scale, '0');
  return fraction ? match[1] + '.' + fraction : match[1];
}
