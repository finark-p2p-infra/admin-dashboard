import { matchAmountUnits, MINIMUM_MATCH_UNITS } from '../../shared/utils/matchAmount';

export interface OfferAmounts {
  amount: string;
  receiveAmount: string;
  minimum: string;
  maximum: string;
}

const RATE_SCALE = 100_000_000n;

/** Round a positive ratio HALF_UP, retaining exact integers at the caller's scale. */
function halfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/** Preview the same eight-place V2 rate used for checking the largest possible match. */
export function indicativeRate(send: string, receive: string): string {
  const amount = matchAmountUnits(send);
  const expected = matchAmountUnits(receive);
  if (amount === null || expected === null) return '—';
  const rate = halfUp(expected * RATE_SCALE, amount);
  return `${rate / RATE_SCALE}.${String(rate % RATE_SCALE).padStart(8, '0')}`;
}

/** Check fresh V2 terms before review. Saved requests replay their original amounts without this check. */
export function validateOfferAmounts(values: OfferAmounts): Partial<Record<keyof OfferAmounts, string>> {
  const errors: Partial<Record<keyof OfferAmounts, string>> = {};
  const amount = matchAmountUnits(values.amount);
  const receive = matchAmountUnits(values.receiveAmount);
  const minimum = values.minimum ? matchAmountUnits(values.minimum) : MINIMUM_MATCH_UNITS;
  const maximum = values.maximum ? matchAmountUnits(values.maximum) : amount;
  const minimumMessage = 'Enter at least 0.01 with up to 15 whole digits and four decimal places.';
  if (amount === null) errors.amount = minimumMessage;
  if (receive === null) errors.receiveAmount = minimumMessage;
  if (minimum === null) errors.minimum = minimumMessage;
  if (values.maximum && maximum === null) errors.maximum = minimumMessage;
  if (amount === null || receive === null || minimum === null || maximum === null) return errors;

  if (minimum > amount) errors.minimum = 'Cannot exceed the amount sent.';
  if (maximum > amount) errors.maximum = 'Cannot exceed the amount sent.';
  else if (minimum > maximum && !errors.minimum) {
    errors.maximum = 'Must be at least the minimum match amount.';
  }
  if (errors.minimum || errors.maximum) return errors;

  // Offer stores the derived rate first. Matching then rounds each leg to four places.
  const rate = halfUp(receive * RATE_SCALE, amount);
  if (rate === 0n || rate >= 10n ** 19n) {
    errors.receiveAmount = 'These amounts produce a rate outside the supported range.';
  } else if (halfUp(amount * rate, RATE_SCALE) < MINIMUM_MATCH_UNITS) {
    errors.receiveAmount = 'Increase the expected amount. The full offer converts to less than 0.01 at the rounded rate.';
  } else if (halfUp(maximum * rate, RATE_SCALE) < MINIMUM_MATCH_UNITS) {
    errors.maximum = 'Increase the maximum match amount so a match can receive at least 0.01 before fees.';
  }
  return errors;
}
