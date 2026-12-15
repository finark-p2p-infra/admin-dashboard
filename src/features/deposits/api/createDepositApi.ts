import { depositRequest } from './depositsApi';

export interface CreateDepositAttempt { userId: string; userLabel: string; key: string; currency: string; amount: string }
export interface CreatedDeposit { depositId: string; depositReference: string; status: string }

/** Submit the same user, amount and key on every retry; a failed response may be uncertain. */
export async function createDeposit(attempt: CreateDepositAttempt): Promise<CreatedDeposit> {
  const { body: value, correlationId } = await depositRequest('/api/v1/deposits', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-User-ID': attempt.userId, 'Idempotency-Key': attempt.key,
  }, body: JSON.stringify({ currency: attempt.currency, amount: attempt.amount }) });
  const result = value as Partial<CreatedDeposit> | null;
  if (!result || typeof result.depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.depositId)
      || typeof result.depositReference !== 'string' || !result.depositReference || result.depositReference === attempt.key
      || !result.status || !['INITIATED', 'PENDING', 'VERIFIED', 'CREDIT_PENDING', 'COMPLETED', 'FAILED', 'FAILED_REQUIRES_REVIEW', 'REJECTED'].includes(result.status)) {
    throw new Error('The deposit response was incomplete. Reference ' + correlationId);
  }
  return result as CreatedDeposit;
}
