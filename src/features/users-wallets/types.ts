export type UserStatus = 'Active' | 'Suspended';

export interface WalletSummary {
  currency: 'CAD' | 'NGN';
  available: string;
  reserved: string;
}

export interface UserActivity {
  id: string;
  title: string;
  date: string;
  amount: string;
  status: string;
  kind: 'deposit' | 'exchange' | 'transfer';
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  joined: string;
  firstName?: string;
  lastName?: string;
  phoneNumber?: string;
  countryOfResidence?: string;
  nationality?: string;
  kycStatus?: string;
  wallets: WalletSummary[];
  activity: UserActivity[];
}
