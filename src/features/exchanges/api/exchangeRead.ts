import { apiRequest, DashboardApiError } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence } from '../../fees/api/feesApi';

// Only the standalone development rehearsal uses the old local proxy. Built assets always use Gateway.
export const rehearsal = import.meta.env.DEV && import.meta.env.MODE !== 'fee-history-verification';
export const exchangePath = rehearsal ? '/internal/admin/exchanges' : '/api/v1/admin/exchanges';
export const transactionPath = rehearsal ? '/internal/admin/transactions' : '/api/v1/admin/transactions';

/**
 * Read one fixed Exchange resource through the browser session, preserving decimal tokens.
 * The owning query aborts on navigation or grant loss, including during response parsing.
 */
export async function exchangeRead(path: string, signal?: AbortSignal, error = DashboardApiError) {
  const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
  active.throwIfAborted();
  const result = await apiRequest(path, {
    service: 'Exchange', error, expectedStatus: 200, parse: parseFinancialEvidence,
    init: {
      method: 'GET', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
      cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: active,
    },
  });
  active.throwIfAborted();
  return result;
}
