import { amountHint, matchAmountUnits, MINIMUM_MATCH_UNITS, type MinorUnits } from '../../shared/utils/matchAmount';

export interface OfferAmounts {
  fromCurrency: string;
  toCurrency: string;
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

/** Derive the same eight-place V2 rate for preview and validation, rejecting zero and storage overflow. */
function offerRate(amount: bigint, receive: bigint): bigint | null {
  const rate = halfUp(receive * RATE_SCALE, amount);
  return rate === 0n || rate >= 10n ** 19n ? null : rate;
}

/** Show a rate only for exact amounts in the selected currencies. The service sets the actual offer rate. */
export function indicativeRate(values: OfferAmounts, minorUnits: MinorUnits): string {
  const amount = matchAmountUnits(values.amount, minorUnits[values.fromCurrency]);
  const expected = matchAmountUnits(values.receiveAmount, minorUnits[values.toCurrency]);
  if (amount === null || expected === null) return '—';
  const rate = offerRate(amount, expected);
  if (rate === null) return '—';
  return `${rate / RATE_SCALE}.${String(rate % RATE_SCALE).padStart(8, '0')}`;
}

/** Compute the gross value of one permitted match at the exact eight-place V2 rate. */
function grossUnits(principal: bigint, rate: bigint, receiveScale: number): bigint {
  const increment = 10n ** BigInt(4 - receiveScale);
  return halfUp(principal * rate, RATE_SCALE * increment) * increment;
}

/** Quote the largest allowed single match. Fee remains authoritative for the deduction and net. */
export function creatorExample(values: OfferAmounts, minorUnits: MinorUnits) {
  const sendAmount = values.maximum || values.amount;
  const sendScale = minorUnits[values.fromCurrency], receiveScale = minorUnits[values.toCurrency];
  const principal = matchAmountUnits(sendAmount, sendScale);
  const amount = matchAmountUnits(values.amount, sendScale);
  const expected = matchAmountUnits(values.receiveAmount, receiveScale);
  const rate = amount && expected && offerRate(amount, expected);
  if (!rate || !principal || !amount || principal > amount) throw new Error('Check the offer amounts before reviewing the fee.');
  const gross = grossUnits(principal, rate, receiveScale);
  const receiveAmount = `${gross / 10_000n}.${String(gross % 10_000n).padStart(4, '0')}`;
  return { sendAmount, receiveAmount };
}

/** Check new V2 terms using Wallet's active scales. Both match limits are in the maker's sending currency. */
export function validateOfferAmounts(values: OfferAmounts, minorUnits: MinorUnits): Partial<Record<keyof OfferAmounts, string>> {
  const errors: Partial<Record<keyof OfferAmounts, string>> = {};
  const sendScale = minorUnits?.[values.fromCurrency];
  const receiveScale = minorUnits?.[values.toCurrency];
  const amount = matchAmountUnits(values.amount, sendScale);
  const receive = matchAmountUnits(values.receiveAmount, receiveScale);
  const minimum = values.minimum ? matchAmountUnits(values.minimum, sendScale) : MINIMUM_MATCH_UNITS;
  const maximum = values.maximum ? matchAmountUnits(values.maximum, sendScale) : amount;
  const sendHint = amountHint(values.fromCurrency, sendScale);
  if (amount === null) errors.amount = sendHint;
  if (receive === null) errors.receiveAmount = amountHint(values.toCurrency, receiveScale);
  if (minimum === null) errors.minimum = sendHint;
  if (values.maximum && maximum === null) errors.maximum = sendHint;
  if (amount === null || receive === null || minimum === null || maximum === null) return errors;

  if (minimum > amount) errors.minimum = 'Cannot exceed the amount sent.';
  if (maximum > amount) errors.maximum = 'Cannot exceed the amount sent.';
  else if (minimum > maximum && !errors.minimum) {
    errors.maximum = 'Must be at least the minimum match amount.';
  }
  if (errors.minimum || errors.maximum) return errors;

  const rate = offerRate(amount, receive);
  if (rate === null) {
    errors.receiveAmount = 'These amounts produce a rate outside the supported range.';
    return errors;
  }
  // Offer prices the largest permitted leg once at the receiving scale. Inputs are in ten-thousandths.
  const gross = grossUnits(maximum, rate, receiveScale);
  const field = values.maximum ? 'maximum' : 'receiveAmount';
  if (gross >= 10n ** 19n) {
    errors[field] = 'The largest permitted match exceeds the receiving amount limit.';
  } else if (gross < MINIMUM_MATCH_UNITS) {
    errors[field] = values.maximum
      ? 'Increase the maximum match amount so a match can receive at least 0.01 before fees.'
      : 'Increase the expected amount. The full offer converts to less than 0.01 at the rounded rate.';
  }
  return errors;
}
