# P2P Admin Dashboard

A React and TypeScript dashboard for the P2P platform's operations team. The
initial version uses sample data for the Users & Wallets screen. The other
screens are navigation placeholders; no existing API is contacted.

## Getting started

Requirements: Node.js 20.19 or later in the Node 20 line, or Node.js 22 or
later, and npm. From this directory:

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. To check and build the application, run
`npm run build`; run `npm run typecheck` for TypeScript checks alone, or
`npm run preview` to preview the production build locally.

## Project structure

Keep business-specific UI and API code within its feature directory. Put a
component or helper in `shared/` when it is used by more than one feature.
Add feature-specific API code only when that feature is connected to a backend.

```text
admin-dashboard/
├── public/                      # Static assets
├── src/
│   ├── app/                     # Application routes and providers
│   ├── layouts/                 # Shared dashboard layout and navigation
│   ├── features/
│   │   ├── overview/
│   │   ├── deposits/
│   │   ├── transfers/
│   │   ├── transactions/
│   │   ├── offers/
│   │   ├── fees/
│   │   └── users-wallets/       # Sample-data users and wallets page
│   │       ├── data/            # Fictional user records for the prototype
│   │       ├── pages/
│   │       └── types.ts
│   ├── shared/                  # Reusable components, theme and utilities
│   ├── mocks/                   # Local sample data
│   └── main.tsx                 # React entry point
├── tests/                       # Browser tests as workflows are connected
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

Each feature can add `pages/`, `components/`, `api/`, and `types.ts` as needed.
Placeholder feature folders contain an empty `pages/` directory. Their routes
currently share `src/shared/components/PlaceholderPage.tsx`, which displays the
page title. Replace that route with the feature's page when implementing it.
The root route opens `/users-wallets`.

On Users & Wallets, select a row to preview that user's details. **View** opens
the full sample profile at `/users-wallets/:userId`; an unknown ID displays a
not-found page. Both views use the same local sample records.

The profile's **Update** dialog is a preview: changes cannot be saved yet.
Wallet cards also show an **Actions** menu with planned Deposit, Transfer,
Withdraw and ledger options; these actions are not connected to the APIs.

Use **Users & wallets → Create user** to add a sample user, optionally with CAD
and/or NGN sample wallets. New sample records are stored in this browser and
appear in the list and detail views after a refresh. They are not sent to the
User or Wallet APIs. Removing this site's browser storage removes those records.
**Create wallet** is available for every sample user in the list preview and
profile. The dialog offers sample currencies the user does not already have;
select at least one to add zero-balance sample wallets in this browser. When
all sample currencies already exist, the dialog reports that none are available.
The supported currencies are currently sample data; a future API will supply
the available wallet options.

## Data and security

All displayed records and balances are fictional and remain in the browser.
Search and selection use this sample data. The dashboard currently has no
authentication, authorization, or connection to the microservices. Existing
service identity headers are placeholders; live administrative actions require
an appropriate authenticated and authorized backend before use with real data.
The screen is a prototype, and displayed values are not financial records.
