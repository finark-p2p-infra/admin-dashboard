import { parseLosslessJson } from '../../fees/api/feesApi';
import { DepositApiError } from './depositsApi';

export interface CreateDepositAttempt { userId: string; userLabel: string; key: string; currency: string; amount: string }
export interface CreatedDeposit { depositId: string; depositReference: string; status: string }

/** Submit the same user, amount and key on every retry; a failed response may be uncertain. */
export async function createDeposit(attempt: CreateDepositAttempt): Promise<CreatedDeposit> {
  const response = await fetch('/api/v1/deposits', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-User-ID': attempt.userId, 'Idempotency-Key': attempt.key,
  }, body: JSON.stringify({ currency: attempt.currency, amount: attempt.amount }) });
  let value: unknown;
  try { value = parseLosslessJson(await response.text()); } catch { throw new Error('The service response could not be read; the deposit may have been created.'); }
  if (!response.ok) {
    const body = value as { message?: unknown } | null;
    throw new DepositApiError(typeof body?.message === 'string' ? body.message : `Deposit request failed (${response.status}).`, response.status);
  }
  const result = value as Partial<CreatedDeposit> | null;
  if (!result || typeof result.depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.depositId)
      || typeof result.depositReference !== 'string' || typeof result.status !== 'string') throw new Error('The response was incomplete; the deposit may have been created.');
  return result as CreatedDeposit;
}
