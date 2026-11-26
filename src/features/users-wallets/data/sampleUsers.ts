import type { UserRecord } from '../types';

// Local sample data for the UI prototype. It does not represent real accounts.
export const sampleUsers: UserRecord[] = [
  {
    id: 'USR-00124',
    name: 'Amara Okafor',
    email: 'amara.okafor@example.com',
    status: 'Active',
    joined: 'Jan 12, 2025',
    wallets: [
      { currency: 'CAD', available: '1,250.00', reserved: '250.00' },
      { currency: 'NGN', available: '200,000.00', reserved: '0.00' },
    ],
    activity: [
      { id: 'DEP-104583', title: 'Deposit approved', date: 'Jan 28, 2025', amount: '+500.00 CAD', status: 'Completed', kind: 'deposit' },
      { id: 'EXC-102467', title: 'Currency exchange', date: 'Jan 25, 2025', amount: '250.00 CAD', status: 'Completed', kind: 'exchange' },
      { id: 'TRF-208771', title: 'Transfer submitted', date: 'Jan 21, 2025', amount: '100.00 CAD', status: 'Simulated', kind: 'transfer' },
    ],
  },
  {
    id: 'USR-00118',
    name: 'Daniel Thompson',
    email: 'daniel.thompson@example.com',
    status: 'Active',
    joined: 'Jan 10, 2025',
    wallets: [
      { currency: 'CAD', available: '480.00', reserved: '0.00' },
      { currency: 'NGN', available: '75,000.00', reserved: '25,000.00' },
    ],
    activity: [
      { id: 'DEP-104572', title: 'Deposit approved', date: 'Jan 27, 2025', amount: '+300.00 CAD', status: 'Completed', kind: 'deposit' },
      { id: 'EXC-102429', title: 'Currency exchange', date: 'Jan 20, 2025', amount: '100.00 CAD', status: 'Completed', kind: 'exchange' },
    ],
  },
  {
    id: 'USR-00105',
    name: 'Amina Bello',
    email: 'amina.bello@example.com',
    status: 'Active',
    joined: 'Jan 08, 2025',
    wallets: [
      { currency: 'CAD', available: '315.00', reserved: '50.00' },
      { currency: 'NGN', available: '620,000.00', reserved: '0.00' },
    ],
    activity: [
      { id: 'TRF-208765', title: 'Transfer submitted', date: 'Jan 26, 2025', amount: '50,000.00 NGN', status: 'Simulated', kind: 'transfer' },
    ],
  },
  {
    id: 'USR-00093',
    name: 'Grace Nwosu',
    email: 'grace.nwosu@example.com',
    status: 'Suspended',
    joined: 'Dec 18, 2024',
    wallets: [
      { currency: 'CAD', available: '72.50', reserved: '0.00' },
      { currency: 'NGN', available: '18,000.00', reserved: '0.00' },
    ],
    activity: [],
  },
  {
    id: 'USR-00086',
    name: 'Michael Eze',
    email: 'michael.eze@example.com',
    status: 'Active',
    joined: 'Dec 12, 2024',
    wallets: [
      { currency: 'CAD', available: '2,100.00', reserved: '300.00' },
      { currency: 'NGN', available: '44,000.00', reserved: '0.00' },
    ],
    activity: [
      { id: 'EXC-102401', title: 'Currency exchange', date: 'Jan 18, 2025', amount: '200.00 CAD', status: 'Completed', kind: 'exchange' },
    ],
  },
];
