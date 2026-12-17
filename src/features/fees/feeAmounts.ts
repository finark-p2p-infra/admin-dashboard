import { decimalUnits, isCurrencyScale, type MinorUnits } from '../../shared/utils/matchAmount';
import type { NewFeeConfiguration } from './api/feesApi';

type FeeTerms = Pick<NewFeeConfiguration, 'type' | 'method' | 'currency' | 'value' | 'minFee' | 'maxFee'>;
type FeeErrors = Partial<Record<'currency' | 'value' | 'minFee' | 'maxFee', string>>;

/**
 * Check draft amounts against Fee's configuration column and the applicable funding or receipt currency.
 * A transaction rule is selected by the currency sent. Percentages remain rates at all times.
 */
export function validateFeeAmounts(values: FeeTerms, units: MinorUnits): FeeErrors {
  const errors: FeeErrors = {};
  if (!isCurrencyScale(units[values.currency])) errors.currency = 'Choose an active currency.';
  const receivers = values.type === 'Transaction'
    ? Object.entries(units).filter(([code]) => code !== values.currency)
    : Object.entries(units).filter(([code]) => code === values.currency && ['Deposit', 'Withdrawal'].includes(values.type));
  const amounts: Partial<Record<'value' | 'minFee' | 'maxFee', bigint>> = {};
  for (const field of ['value', 'minFee', 'maxFee'] as const) {
    const text = values[field]?.trim();
    if (!text && field !== 'value') continue;
    const amount = decimalUnits(text, 6, 13);
    if (amount === null) {
      errors[field] = 'Enter up to 13 whole digits and six decimal places.';
    } else if (field === 'value' && values.method === 'Percentage') {
      if (amount > 100_000_000n) errors.value = 'Percentage must not exceed 100.';
    } else {
      const invalid = receivers.find(([, scale]) => decimalUnits(text, scale, 13) === null);
      if (invalid) errors[field] = 'Use up to ' + invalid[1] + ' decimal places for ' + invalid[0] + ' receipts.';
      else amounts[field] = amount;
    }
  }
  if (amounts.minFee !== undefined && amounts.maxFee !== undefined && amounts.minFee > amounts.maxFee) {
    errors.maxFee = 'Maximum fee must be at least the minimum fee.';
  }
  if (['Deposit', 'Withdrawal'].includes(values.type) && decimalUnits(values.value.trim(), 6, 13) === 0n
      && amounts.minFee && amounts.minFee > 0n) errors.minFee = 'A zero fee cannot have a positive minimum.';
  return errors;
}
