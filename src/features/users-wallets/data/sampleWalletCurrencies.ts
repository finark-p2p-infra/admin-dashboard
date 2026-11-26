import type { WalletSummary } from '../types';

/** Prototype currencies until availability is provided by the Wallet API. */
export const SAMPLE_WALLET_CURRENCIES: readonly WalletSummary['currency'][] = ['CAD', 'NGN'];

export function isSampleWalletCurrency(value: unknown): value is WalletSummary['currency'] {
  return typeof value === 'string' && SAMPLE_WALLET_CURRENCIES.includes(value as WalletSummary['currency']);
}
