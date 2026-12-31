import { decimalUnits, isCurrencyScale, matchAmountUnits, type MinorUnits } from '../../shared/utils/matchAmount';
import type { FeeConfiguration, NewFeeConfiguration } from './api/feesApi';

declare const __FEE_CURRENCIES__: { currencies: string[]; minorUnits: MinorUnits } | null;

/** Authenticated Fee forms use the active currencies from Fee's pinned Commons build. */
export const feeCurrencies = typeof __FEE_CURRENCIES__ === 'undefined' ? null : __FEE_CURRENCIES__;

/** Only historical transaction rules can lack a specific receiving currency. */
export function feeAmountCurrency(config: FeeConfiguration) {
  if (config.type !== 'Transaction') return config.currency;
  if (!config.feeCurrency) return 'fee currency';
  return config.feeCurrency === 'Receiving currency' ? 'receiving currency' : config.currency;
}

/** Format the exact service value without converting financial decimals to floating point. */
export function displayFeeValue(config: FeeConfiguration) {
  return config.method === 'Percentage' ? `${config.value}%` : `${config.value} ${feeAmountCurrency(config)}`;
}

type FeeTerms = Pick<NewFeeConfiguration, 'method' | 'currency' | 'value' | 'minFee' | 'maxFee'>;
type FeeErrors = Partial<Record<'currency' | 'value' | 'minFee' | 'maxFee', string>>;

/** Check exact amounts in the selected currency. Percentage rates use Fee's full six-place scale. */
export function validateFeeAmounts(values: FeeTerms, units: MinorUnits): FeeErrors {
  const errors: FeeErrors = {};
  const scale = units[values.currency];
  if (!isCurrencyScale(scale)) errors.currency = 'Choose an active currency.';
  const amounts: Partial<Record<'value' | 'minFee' | 'maxFee', bigint>> = {};
  for (const field of ['value', 'minFee', 'maxFee'] as const) {
    const text = values[field]?.trim();
    if (!text && field !== 'value') continue;
    const amount = decimalUnits(text, 6, 13);
    if (amount === null) {
      errors[field] = 'Enter up to 13 whole digits and six decimal places.';
    } else if ((field !== 'value' || values.method === 'Flat') && isCurrencyScale(scale)
        && decimalUnits(text, scale, 13) === null) {
      errors[field] = 'Use up to ' + scale + ' decimal places for ' + values.currency + '.';
    } else amounts[field] = amount;
  }
  if (amounts.minFee !== undefined && amounts.maxFee !== undefined && amounts.minFee > amounts.maxFee) {
    errors.maxFee = 'Maximum fee must be at least the minimum fee.';
  }
  if (amounts.value === 0n && (amounts.minFee ?? 0n) > 0n) errors.minFee = 'A zero fee cannot have a positive minimum.';
  return errors;
}

/** Apply the principal minimum, currency scale and Fee's narrower 13-digit storage limit before preview. */
export function validFeeGross(value: string, scale: number | undefined): boolean {
  return matchAmountUnits(value, scale) !== null && decimalUnits(value, 6, 13) !== null;
}

/** Explain the effective lower bound and the narrower storage limit for both kinds of Fee preview. */
export function feeGrossHint(scale: number | undefined): string {
  if (!isCurrencyScale(scale)) return 'Currency precision unavailable.';
  const minimum = scale === 0 ? '1' : scale === 1 ? '0.1' : '0.01';
  return 'At least ' + minimum + ', up to 13 whole digits and ' + scale + ' decimal places.';
}
