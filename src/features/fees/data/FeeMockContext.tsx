import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type FeeType = 'Transaction' | 'Transfer' | 'Withdrawal' | 'FX spread';
export type FeeMethod = 'Percentage' | 'Flat';
export type FeeStatus = 'Draft' | 'Active' | 'Inactive';
export type FeeCollection = 'Send amount' | 'Receive amount' | 'Available wallet balance';
export type FeeCurrencySide = 'Sending currency' | 'Receiving currency';

export interface FeeConfiguration {
  id: string;
  type: FeeType;
  currency: string;
  method: FeeMethod;
  value: string;
  minFee?: string;
  maxFee?: string;
  collection: FeeCollection;
  feeCurrency: FeeCurrencySide;
  status: FeeStatus;
  effectiveFrom: string;
  effectiveTo?: string;
  version: number;
}

export type NewFeeConfiguration = Omit<FeeConfiguration, 'id' | 'version'>;

interface FeeMockContextValue {
  configs: FeeConfiguration[];
  createConfig: (input: NewFeeConfiguration) => FeeConfiguration;
}

const FeeMockContext = createContext<FeeMockContextValue | null>(null);

// These values are fictional and never leave the browser.
const initialConfigs: FeeConfiguration[] = [
  { id: 'sample-cad-transaction', type: 'Transaction', currency: 'CAD', method: 'Percentage', value: '1.00',
    collection: 'Send amount', feeCurrency: 'Sending currency', status: 'Active', effectiveFrom: '2025-01-01', version: 1 },
  { id: 'sample-ngn-transaction', type: 'Transaction', currency: 'NGN', method: 'Percentage', value: '0.75',
    collection: 'Send amount', feeCurrency: 'Sending currency', status: 'Active', effectiveFrom: '2025-01-01', version: 1 },
  { id: 'sample-cad-draft', type: 'Transaction', currency: 'CAD', method: 'Flat', value: '2.00',
    collection: 'Available wallet balance', feeCurrency: 'Sending currency', status: 'Draft', effectiveFrom: '2030-01-01', version: 2 },
  { id: 'sample-cad-transfer', type: 'Transfer', currency: 'CAD', method: 'Flat', value: '2.00',
    collection: 'Available wallet balance', feeCurrency: 'Sending currency', status: 'Active', effectiveFrom: '2025-01-01', version: 1 },
];

/** Keep example fee configurations in memory while navigating the dashboard. */
export function FeeMockProvider({ children }: { children: ReactNode }) {
  const [configs, setConfigs] = useState<FeeConfiguration[]>(initialConfigs);

  /** Add a sample configuration without contacting the Fee service. */
  const createConfig = useCallback((input: NewFeeConfiguration): FeeConfiguration => {
    // Match the service's version grouping while keeping these numbers illustrative.
    const previousVersion = configs.reduce((highest, config) =>
      config.type === input.type && config.currency === input.currency && config.method === input.method
        ? Math.max(highest, config.version) : highest, 0);
    const created = { ...input, id: `sample-${crypto.randomUUID()}`, version: previousVersion + 1 };
    setConfigs((current) => [created, ...current]);
    return created;
  }, [configs]);

  const value = useMemo(() => ({ configs, createConfig }), [configs, createConfig]);
  return <FeeMockContext.Provider value={value}>{children}</FeeMockContext.Provider>;
}

/** Access the temporary fee examples shared by the mock pages. */
export function useFeesMock(): FeeMockContextValue {
  const value = useContext(FeeMockContext);
  if (!value) throw new Error('useFeesMock must be used within FeeMockProvider');
  return value;
}
