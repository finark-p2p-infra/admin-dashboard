import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { UserRecord, WalletSummary } from '../types';
import { sampleUsers } from './sampleUsers';
import { isSampleWalletCurrency } from './sampleWalletCurrencies';

const STORAGE_KEY = 'p2p-admin.sample-users.v1';
const STORAGE_VERSION = 1;

export interface CreateSampleUserInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  countryOfResidence: string;
  nationality: string;
  createWallet: boolean;
  currencies: WalletSummary['currency'][];
}

export class DuplicateSampleUserError extends Error {
  constructor() {
    super('A sample user with this email already exists.');
    this.name = 'DuplicateSampleUserError';
  }
}

export class SampleStorageError extends Error {
  constructor(message = 'Sample data could not be saved in this browser. Check browser storage settings and try again.') {
    super(message);
    this.name = 'SampleStorageError';
  }
}

export class SampleWalletCreationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SampleWalletCreationError';
  }
}

export class SampleUserNotFoundError extends Error {
  constructor() {
    super('This sample user could not be found.');
    this.name = 'SampleUserNotFoundError';
  }
}

interface SampleUsersContextValue {
  users: UserRecord[];
  storageError: string | null;
  createUser: (input: CreateSampleUserInput) => UserRecord;
  createWallets: (userId: string, currencies: WalletSummary['currency'][]) => UserRecord;
}

const SampleUsersContext = createContext<SampleUsersContextValue | null>(null);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isWallet(value: unknown): boolean {
  return isObject(value) && isSampleWalletCurrency(value.currency)
    && typeof value.available === 'string' && typeof value.reserved === 'string';
}

function isActivity(value: unknown): boolean {
  return isObject(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && typeof value.date === 'string' && typeof value.amount === 'string'
    && typeof value.status === 'string'
    && (value.kind === 'deposit' || value.kind === 'exchange' || value.kind === 'transfer');
}

function isUserRecord(value: unknown): value is UserRecord {
  return isObject(value) && typeof value.id === 'string' && value.id.length > 0
    && typeof value.name === 'string' && typeof value.email === 'string'
    && (value.status === 'Active' || value.status === 'Suspended') && typeof value.joined === 'string'
    && isOptionalString(value.firstName) && isOptionalString(value.lastName)
    && isOptionalString(value.phoneNumber) && isOptionalString(value.countryOfResidence)
    && isOptionalString(value.nationality) && isOptionalString(value.kycStatus)
    && Array.isArray(value.wallets) && value.wallets.every(isWallet)
    && new Set(value.wallets.map((wallet: WalletSummary) => wallet.currency)).size === value.wallets.length
    && Array.isArray(value.activity) && value.activity.every(isActivity);
}

interface StoredSampleData {
  users: UserRecord[];
  seedWallets: Record<string, WalletSummary[]>;
  original: Record<string, unknown>;
}

/** Read local users and additions to bundled users without modifying the seeds. */
function readSampleData(): StoredSampleData {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    throw new SampleStorageError('Sample data could not be read from this browser. Check browser storage settings.');
  }
  if (raw === null) return { users: [], seedWallets: {}, original: {} };

  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    throw new SampleStorageError('Saved sample data is invalid. Repair or clear it before creating another user.');
  }
  if (!isObject(saved) || saved.version !== STORAGE_VERSION || !Array.isArray(saved.users)
      || !saved.users.every(isUserRecord)) {
    throw new SampleStorageError('Saved sample data has an unsupported format. Repair or clear it before creating another user.');
  }
  const seedWallets = saved.seedWallets ?? {};
  if (!isObject(seedWallets) || Object.entries(seedWallets).some(([id, wallets]) => {
    if (!Array.isArray(wallets) || !wallets.every(isWallet)) return true;
    const currencies = wallets.map((wallet: WalletSummary) => wallet.currency);
    const seed = sampleUsers.find((user) => user.id === id);
    return new Set(currencies).size !== currencies.length
      || (seed !== undefined && currencies.some((currency) => seed.wallets.some((wallet) => wallet.currency === currency)));
  })) {
    throw new SampleStorageError('Saved sample wallet data has an unsupported format. Repair or clear it before continuing.');
  }
  return { users: saved.users, seedWallets: seedWallets as Record<string, WalletSummary[]>, original: saved };
}

function initialState(): { data: StoredSampleData; storageError: string | null } {
  try {
    return { data: readSampleData(), storageError: null };
  } catch (error) {
    return { data: { users: [], seedWallets: {}, original: {} }, storageError: error instanceof Error ? error.message : 'Sample data could not be read.' };
  }
}

export function SampleUsersProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initialState);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) setState(initialState());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const createUser = useCallback((input: CreateSampleUserInput): UserRecord => {
    // Re-read before each write so updates made in another tab are included.
    const stored = readSampleData();
    const addedUsers = stored.users;
    const email = input.email.trim().toLowerCase();
    if ([...sampleUsers, ...addedUsers].some((user) => user.email.trim().toLowerCase() === email)) {
      throw new DuplicateSampleUserError();
    }

    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    const currencies = input.createWallet ? [...new Set(input.currencies)] : [];
    if (!firstName || !lastName || !email || (input.createWallet && currencies.length === 0)
        || currencies.some((currency) => !isSampleWalletCurrency(currency))) {
      throw new Error('Enter the required user details and select at least one supported wallet currency.');
    }
    const created: UserRecord = {
      id: `SAMPLE-${crypto.randomUUID()}`,
      firstName,
      lastName,
      name: `${firstName} ${lastName}`,
      email,
      phoneNumber: input.phoneNumber.trim() || undefined,
      countryOfResidence: input.countryOfResidence.trim() || undefined,
      nationality: input.nationality.trim() || undefined,
      kycStatus: 'Not started',
      status: 'Active',
      joined: new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date()),
      wallets: currencies.map((currency) => ({ currency, available: '0.00', reserved: '0.00' })),
      activity: [],
    };
    const next = [...addedUsers, created];
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored.original, version: STORAGE_VERSION, users: next }));
    } catch {
      throw new SampleStorageError();
    }
    setState({ data: { ...stored, users: next }, storageError: null });
    return created;
  }, []);

  const createWallets = useCallback((userId: string, requestedCurrencies: WalletSummary['currency'][]): UserRecord => {
    // Re-read before writing so a change from another tab is not silently lost.
    const stored = readSampleData();
    const addedUsers = stored.users;
    const matchingUsers = addedUsers.filter((user) => user.id === userId);
    const seed = sampleUsers.find((user) => user.id === userId);
    if (matchingUsers.length === 0 && !seed) {
      throw new SampleUserNotFoundError();
    }
    if (matchingUsers.length > 1 || (seed && matchingUsers.length)) {
      throw new SampleStorageError('Saved sample data contains duplicate user IDs. Repair or clear it before creating wallets.');
    }
    if (!Array.isArray(requestedCurrencies) || requestedCurrencies.length === 0
        || requestedCurrencies.some((currency) => !isSampleWalletCurrency(currency))) {
      throw new SampleWalletCreationError('Select at least one supported wallet currency.');
    }
    const user = seed ? { ...seed, wallets: [...seed.wallets, ...(stored.seedWallets[userId] ?? [])] } : matchingUsers[0];
    const currencies = [...new Set(requestedCurrencies)];
    if (currencies.some((currency) => user.wallets.some((wallet) => wallet.currency === currency))) {
      throw new SampleWalletCreationError('One or more selected wallets already exist. Refresh the page and choose an available currency.');
    }
    const newWallets: WalletSummary[] = currencies.map((currency) => ({ currency, available: '0.00', reserved: '0.00' }));
    const updated: UserRecord = {
      ...user,
      wallets: [...user.wallets, ...newWallets],
    };
    const next = seed ? addedUsers : addedUsers.map((record) => record.id === userId ? updated : record);
    const seedWallets = seed
      ? { ...stored.seedWallets, [userId]: [...(stored.seedWallets[userId] ?? []), ...newWallets] }
      : stored.seedWallets;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored.original, version: STORAGE_VERSION, users: next, seedWallets }));
    } catch {
      throw new SampleStorageError();
    }
    setState({ data: { ...stored, users: next, seedWallets }, storageError: null });
    return updated;
  }, []);

  const value = useMemo(() => ({ users: [...sampleUsers.map((user) => ({ ...user,
    wallets: [...user.wallets, ...(state.data.seedWallets[user.id] ?? [])] })), ...state.data.users],
    storageError: state.storageError, createUser, createWallets }), [state, createUser, createWallets]);
  return <SampleUsersContext.Provider value={value}>{children}</SampleUsersContext.Provider>;
}

export function useSampleUsers(): SampleUsersContextValue {
  const context = useContext(SampleUsersContext);
  if (!context) throw new Error('useSampleUsers must be used within SampleUsersProvider');
  return context;
}
