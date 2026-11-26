# P2P Admin Dashboard

A React and TypeScript dashboard for the P2P platform's operations team. Users
and Wallets connect to the User and Wallet services for local development. Fees
uses sample data; other feature screens remain navigation placeholders.

## Getting started

Requirements: Node.js 20.19 or later in the Node 20 line, or Node.js 22 or
later, and npm. From this directory:

```sh
npm install
npm run dev
```

Start the User and Wallet services with their PostgreSQL databases before using
the Users & Wallets pages. The services' own Compose files can be started with
`docker compose up --build` from `../user-auth-api` and `../wallet-ledger-api`.
Wallet's Compose configuration expects the User service on the host at port
8081. Rebuild the images when the service code changes. The dashboard's local
proxy defaults to User at `http://127.0.0.1:8081` and Wallet at
`http://127.0.0.1:8082`. To change those destinations, set `USER_API_URL` and
`WALLET_API_URL` in the environment or the dashboard's `.env.local`, then
restart Vite. For example, a Wallet service started directly with its default
application properties listens on 8080.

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
│   │   ├── fees/                # Sample fee configuration and history screens
│   │   │   ├── data/            # In-memory mock configuration state
│   │   │   └── pages/
│   │   └── users-wallets/       # User and wallet feature
│   │       ├── api/             # Service contracts and API calls
│   │       ├── components/
│   │       ├── data/            # Legacy sample data, no longer the live source
│   │       ├── pages/
│   │       └── types.ts
│   ├── shared/                  # Reusable components, theme and utilities
│   ├── mocks/                   # Local sample data
│   └── main.tsx                 # React entry point
├── tests/                       # Workflow and service integration tests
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

The **Offers** navigation group expands to **Offers** (`/offers`) and
**Create Offers** (`/offers/new`). Both pages currently display placeholders;
the offer management screens are planned for a later implementation.

The **Fees** group includes **Fee configurations** (`/fees`), **Create fee**
(`/fees/new`), and **Calculation history** (`/fees/history`). These are
interactive mock screens using sample data; they do not call Fee Revenue or
change real fee rules. New mock configurations exist only in memory and reset
on refresh. Fee calculations in history are fictional samples.

On Users & Wallets, select a row to preview that user's details. **View** opens
the full profile at `/users-wallets/:userId`. User records and wallets are
loaded from the services. The list supports server-side search and pagination.

The profile's **Update** dialog is a preview: changes cannot be saved yet.
Wallet cards also show an **Actions** menu with planned Deposit, Transfer,
Withdraw and ledger options; these actions are not connected to the APIs.

Use **Users & wallets → Create user** to create a User service record, with
optional wallets for the selected currencies. **Create wallet** is also
available for existing users. Wallet supplies both supported currencies and
the currencies missing from each user; select at least one when creating wallets.

User and wallet creation are separate operations. If the user is created but
the wallet request has an uncertain outcome, the dashboard retains the wallet
request in this browser tab and retries that request using the original
idempotency key. It does not create the user again. If the User API's creation
response is lost, its outcome is unknown: check the user list before taking
another action. User creation does not yet provide an idempotency contract.
Legacy sample records remain in browser storage but are not sent to the APIs
or shown as live users.

To run the service-contract tests using disposable Docker services and databases:

```sh
sh tests/integration/run.sh
```

The test runner creates an isolated Compose project and removes its containers
and volumes when finished. It does not use the services' normal databases.

## Data and security

User records and balances are real service data; fee records are samples. The dashboard and these
administrative/internal service endpoints currently have no authentication or
authorization. The Vite development and preview servers bind to loopback and
proxy only the routes used by this feature; this is a local development bridge,
not a secure production gateway. Do not expose it to untrusted networks or use
it with production data. A properly authenticated and authorized admin gateway
is required before deployment. A static `dist/` deployment also needs such a
gateway; the local Vite proxy is not part of the built frontend.
