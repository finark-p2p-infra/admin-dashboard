import { adminGet, DashboardApiError } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence } from '../../fees/api/feesApi';
import { rehearsal } from '../../../shared/fullAmount';

export { rehearsal };
export const exchangePath = rehearsal ? '/internal/admin/exchanges' : '/api/v1/admin/exchanges';
export const transactionPath = rehearsal ? '/internal/admin/transactions' : '/api/v1/admin/transactions';

/**
 * Read one fixed Exchange resource through the browser session, preserving decimal tokens.
 * The owning query aborts on navigation or grant loss, including during response parsing.
 */
export async function exchangeRead(path: string, signal?: AbortSignal, error = DashboardApiError) {
  return adminGet(path, { service: 'Exchange', error, parse: parseFinancialEvidence }, signal);
}
