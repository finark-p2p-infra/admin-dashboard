import { apiRequest, DashboardApiError } from '../../../shared/http/apiErrors';
import { decimalUnits } from '../../../shared/utils/matchAmount';
import { parseFinancialEvidence } from './feesApi';

export const categories = {
  DEPOSIT_FEE: 'Deposit fees',
  WITHDRAWAL_FEE: 'Withdrawal fees',
  ROUNDING_CHARGE: 'Rounding charges',
  FEE: 'Other recorded fees',
} as const;
export type Category = keyof typeof categories;
export interface RevenueFilters { currency?: string; category?: Category }
interface Totals { collected: string; reversed: string; net: string }
export interface CurrencyRevenue extends Totals {
  currency: string;
  categories: (Totals & { category: Category })[];
}

/** Validate confirmed totals without converting ledger amounts to floating point or pricing in the browser. */
function validTotals(row: unknown): row is Totals {
  if (!row || typeof row !== 'object') return false;
  const { collected, reversed, net } = row as Partial<Totals>;
  // Lifetime collections can exceed the size of an individual posting. Check the receipt only.
  const gross = decimalUnits(collected, 4, 40), refunds = decimalUnits(reversed, 4, 40), balance = decimalUnits(net, 4, 40);
  return gross !== null && refunds !== null && balance !== null && gross === refunds + balance;
}

/** Each requested category must appear once, including categories with confirmed zero revenue. */
function validCurrency(row: CurrencyRevenue, filters: RevenueFilters): boolean {
  const expected = new Set(filters.category ? [filters.category] : Object.keys(categories));
  const complete = validTotals(row) && typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency)
    && (!filters.currency || filters.currency === row.currency)
    && Array.isArray(row.categories) && row.categories.every(item => validTotals(item) && expected.delete(item.category))
    && expected.size === 0;
  // Check the one complete snapshot for double counting. Display Wallet's figures unchanged.
  return complete && (['collected', 'reversed'] as const).every(key =>
    row.categories.reduce((sum, item) => sum + decimalUnits(item[key], 4, 40)!, 0n) === decimalUnits(row[key], 4, 40));
}

/**
 * Return a complete Wallet snapshot for the selected filters or reject invalid evidence.
 * The optional signal cancels a superseded report when the session or filters change.
 */
export async function getRevenue(filters: RevenueFilters, signal?: AbortSignal): Promise<CurrencyRevenue[]> {
  const params = new URLSearchParams();
  if (filters.currency) params.set('currency', filters.currency);
  if (filters.category) params.set('category', filters.category);
  const { body, correlationId } = await apiRequest('/api/v1/admin/wallets/revenue' + (params.size ? '?' + params : ''), {
    service: 'Wallet', expectedStatus: 200, parse: parseFinancialEvidence, init: { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal },
  });
  const rows = (body as { currencies?: CurrencyRevenue[] } | null)?.currencies;
  if (!Array.isArray(rows) || !rows.length || !rows.every(row => validCurrency(row, filters))
      || new Set(rows.map(row => row.currency)).size !== rows.length) {
    throw new DashboardApiError('Wallet returned an incomplete revenue report.', undefined, undefined, undefined, correlationId);
  }
  return rows;
}
