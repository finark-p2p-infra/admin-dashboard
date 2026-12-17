# P2P Admin Dashboard

A React and TypeScript dashboard for the P2P platform's operations team. Users,
Wallets, Offers, Fees, Transactions, Deposits and Transfers connect to their
services for local development. Some other screens remain navigation placeholders.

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
proxy defaults to User at `http://127.0.0.1:8081`, Wallet at
`http://127.0.0.1:8080`, Offer at `http://127.0.0.1:8083`, and Fee Revenue at
`http://127.0.0.1:8085`. Set `USER_API_URL`, `WALLET_API_URL`, `OFFER_API_URL`,
and `FEE_API_URL` in the environment or the dashboard's `.env.local` to match
the services you are running, then restart Vite.

The eight local proxy defaults are in `proxy-defaults.json`. For each service,
a non-empty `*_API_URL` override takes precedence over that file. Vite applies
environment values before `.env.[mode].local`, `.env.[mode]`, `.env.local`,
and `.env`, in that order; an empty selected value uses the default. These
settings apply to the local Vite development and preview proxies and do not
configure deployed dashboard hosting.

### Dashboard operator

For `npm run dev` and local preview, set `ADMIN_USER_ID` to your development
operator's UUID in `.env.local` or the shell, then restart Vite. This single
setting replaces the separate Fee, Offer, Deposit, Transfer and Matching
settings. Choose the intended operator if your previous values differed.
The proxy uses the UUID only for supported requests to loopback services.
Each API keeps its own identity headers and permission checks. Customer
actions still use the selected customer. Keep the dashboard private and use
an authenticated gateway for shared deployments.

`npm run dev:performance` reads `adminUserId` from the workspace's
`postman-performance-testing/environments/performance.postman_environment.json`
and sets `ADMIN_USER_ID` for that process. It leaves `.env.local` unchanged.

### Full-amount testing

From the API workspace start the matching stack with
`./integration-tests/fma-env.sh local start` or
`./integration-tests/fma-env.sh performance start`. Then choose one
development server from this directory. Both accept only the indicated
loopback address for API requests. The environment chip identifies the
active stack.

| Command | Dashboard | Synthetic gateway |
| --- | --- | --- |
| `npm run dev:fma-local` | `http://127.0.0.1:5183` | `http://127.0.0.1:19180` |
| `npm run dev:fma-performance` | `http://127.0.0.1:5184` | `http://127.0.0.1:19280` |

Both modes pin `ADMIN_USER_ID` to the operator accepted by the synthetic
gateway and ignore service URLs and operator overrides from the shell and env files.
Use synthetic customers only. Each dashboard uses its own browser storage.
Keep the original tab for unresolved requests. Stopping Vite with Ctrl+C
leaves the test stack and its records intact. Use `npm run dev` to return
to ordinary development.

1. Create test users with active wallets in both currencies. Create and
   approve a test deposit for each. Enter the gross amount for verification.
   For example, a 100 CAD deposit credits 99 CAD under the initial policy.
2. In **Transactions → Exchanges**, choose a funded customer, enter a budget,
   find offers and select them in execution order. Fix each row's send or
   receive amount, or choose **Use remaining budget** for one row. Editing
   any amount clears that choice. Review the principal, proposed rounding,
   total debit, net receipt and unspent amount before confirming.
3. With enough capacity at 1,054 NGN per CAD and a 20,000 NGN budget,
   the automatic row buys 18.97 CAD and proposes 5.62 NGN in rounding.
   A manual 18.97 CAD selection leaves 5.62 NGN unspent. With **Use remaining budget**,
   Matching automatically collects the authorized charge once all offers settle.
   **Transactions → Needs Review → Exchange history** shows the confirmed amount.
   Refresh a pending result before using **Reconcile rounding charge**. If the charge
   was waived, use **Release rounding hold** when available.
4. In **Transfers**, use **Test withdrawal** with a funded wallet. Preview
   the included fee and confirm the payout. Select **Simulate payout
   decline** before preview to exercise a definitive failure. Only use
   **Refund** when Transfer reports eligibility. The original 100 CAD debit
   includes the 1 CAD fee and is fully refundable for an eligible failure.
5. Use **Fees → Revenue** to reconcile confirmed movements by currency and
   category. The gateway permits pricing reads and previews only.

Start Offer and its PostgreSQL database with `docker compose up --build` from
`../offer-service-api`. Its Compose configuration expects Wallet on host port
8080; override `WALLET_SERVICE_BASE_URL` when necessary. New offers become
available for customer-selected exchanges; creating an offer does not start
automatic matching.
Viewing or cancelling offers uses the dashboard operator.

Fee Revenue defaults to port 8085, so it can run alongside Wallet. Start it
with a PostgreSQL datasource and
the `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, and
`SPRING_DATASOURCE_PASSWORD` appropriate for that database. Rebuild or restart
Fee Revenue after pulling the participant-history changes. Fee configuration
reads are available without an admin ID. Creating or activating fee rules
uses the dashboard operator. The local bridge sets the separate history
header for calculation reads. These headers are development placeholders.

### Currency precision

Use a Wallet version that returns both `currencies` and `minorUnits` from
`GET /internal/wallets/currencies`. The dashboard checks new deposits, offer
amounts and limits, search budgets, quotes and fee drafts against this catalogue.
When precision is unavailable, refresh the currency list before entering new
terms. Existing records and saved requests retain their original amounts.

For a currency with two minor digits, `10.2300` is valid and `10.231` needs
correction. The dashboard sends the entered decimal string. A historical hold
of `0.0001` stays visible. Transfer review shows the payout principal for retry
and the recorded total debit for refund.

Offer previews use eight decimal places for rates. Transaction fee percentages
allow six places. Flat participant fees and limits must fit every active
receiving currency for the selected sending currency. New transaction drafts
default to deduction from the receipt. Matching and Fee supply the actual
quote, fees and net amounts.

### Deposits and transfers

Start Deposit and Transfer with their required databases, Wallet and Fee services.
Set `DEPOSIT_API_URL` (default `http://127.0.0.1:8082`) and `TRANSFER_API_URL`
(default `http://127.0.0.1:8087`) to their actual origins, with distinct ports for
all local services. For admin actions the proxy sends the dashboard operator
as `X-User-Id` with the `ADMIN` role to Deposit and as `X-Admin-Id` to Transfer.

Update Wallet, then Deposit, before using **Check credit status**. Older Deposit
versions send another Wallet credit command on the same admin route. With D19A,
approval dispatches once. The check uses the original ledger evidence and can
complete a pending deposit without requesting another credit. If the credit
remains unconfirmed, investigate using the deposit ID. **Refresh status** only
reloads the deposit record.

For D19B, update Wallet and Deposit first. Both need the `local` profile
for the isolated development setup. Use **Recover deposit** only when the
service offers it. Confirm the original collection and customer, verify that
the payment was never reversed, and correct any Wallet refusal first. Enter a
reason without payment details. Recovery can credit the available balance
if Wallet finds no original credit. A posted credit returns the same receipt.
After a lost response, refresh and use **Check credit status**. This check also
appears after a declined recovery so a late original credit can be confirmed.
If recovery is
still pending, **Resume recovery** requires a fresh confirmation for the same
deposit. Use the displayed reference to investigate any unresolved result.
The dashboard sends these actions to Deposit. Production requires trusted
admin and service identities.

An uncertain approval or rejection retains its original request identity in browser
storage. Check the deposit status before resubmitting. Acknowledge an updated
status to clear the local request. Clearing browser storage loses that record.

Under **Deposits → Create Deposit**, choose an active user and wallet and create
a pending test deposit. The review link opens that record for approval and
wallet credit. Creating a deposit does not verify a bank payment. The creation
request is saved in the current browser session for same-key recovery if its
response is lost; clearing session storage removes that local recovery record.

Transfers and withdrawals share a list with service-provided retry and refund
eligibility. Payout adapters currently simulate transfers and do not send money to
a bank. Refunds with an uncertain Wallet response remain pending and can be
resumed with their original Wallet identity; payout retry remains blocked. Before
upgrading, reconcile any unresolved refunds from older Transfer versions because
the new refund-intent state cannot infer prior uncertain outcomes. Real payout
providers require durable payout idempotency and reconciliation before use.
Transfer action reasons are not yet stored in a durable operator audit history.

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
│   │   ├── offers/              # Offer management screens
│   │   │   ├── api/
│   │   │   └── pages/
│   │   ├── fees/                # Fee configuration and history screens
│   │   │   ├── api/             # Fee service contracts and decimal handling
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

The **Offers** navigation group includes **Offers** (`/offers`), **Create Offers**
(`/offers/new`), and **Find offers** (`/offers/discover`). The list uses the Offer service's user ID and
status filters and server-side pagination. Creating an offer requires active
wallets in both currencies for settlement. It reserves the user's sending funds
and becomes available for customers to select. Turn on **Expire automatically**
to require a future date and time. Creating an open-ended offer requires Offer's
`OFFER_MANUAL_RECOVERY_ENABLED` setting. Cancellation requires an operator
reason. The dashboard displays a release amount when the cancellation receipt
confirms it. Find offers uses the live marketplace
for the selected user and collects an ordered selection in the current screen;
results are indicative and do not reserve funds or offer capacity. To review a
quote and confirm an exchange, use the Exchanges workflow under Transactions.

**Fully claimed** means that Offer has no capacity left for a new match. The
capacity summary compares current claims with all matches that Matching has
recorded as completed, across every history page. Pending includes claims that
are still processing or under review. A pending amount does not establish a
Wallet balance. **Check Needs Review for this offer** filters unresolved cases by
offer ID. Some in-progress claims may have no case yet. Expired and cancelled
offers have zero available to match even when unclaimed funds remain. An
active remainder below the minimum match is also shown as unclaimed.

In **Offer details**, choose **View match history** to see completed matches,
newest first. Amount used is in the offer's target currency. Exchange amount
is in the offer's source currency. Name lookup runs separately for the matcher
IDs on the current page. The local read route uses a loopback `MATCHING_API_URL`.

Offer creation saves its exact payload and idempotency key in the browser tab
before sending. If the result is uncertain, retry the same request or review
the user's offers and wallet; a retry after expiry may not establish the
original result. Admin cancellation does not replay a completed response. When
its result is uncertain, check the current offer status and use only the saved
key and reason for an explicit retry. Keep the tab and its session storage
available while reconciling either operation.

On an inactive offer, **Fund recovery** shows the Offer service's eligible,
protected, and confirmed recovered amounts. The current available Wallet
balance is shown separately. Starting recovery uses the saved request key
and the service determines the eligible amount. Check a pending operation
by its ID and resume that operation if Wallet confirmation is still pending.

For local recovery, use a loopback `OFFER_API_URL` and set `ADMIN_USER_ID`
to your test operator's UUID. In Offer's local profile, enable
`OFFER_INACTIVE_RECOVERY_ENABLED`. The Vite proxy sets
`X-Admin-User-Id` for the four recovery requests and requires a same-origin
request to start or resume recovery. For shared deployments, use an authenticated
gateway that checks operator permissions and applies origin or CSRF controls to writes.

The **Fees** group includes **Fee configurations** (`/fees`), **Create fee**
(`/fees/new`), **Calculation history** (`/fees/history`) and **Revenue**
(`/fees/revenue`). The configuration list uses
service-side filters and pagination. Creating a draft writes a real Fee Revenue
record; activation can replace the active rule for the same fee type and
currency. Review the activation details before proceeding. For exchange
participant fees, history uses the transaction ID and **Exchange participant
fees** reference type; participant IDs and roles are shown when recorded.
Legacy or non-participant records may not include those fields.

### Funding and confirmed revenue

Deposit and withdrawal rules have separate tabs. Choose an active rule to
preview its included fee and net amount. A preview records a calculation in
Fee without moving money. The dashboard verifies the version, currency and
gross amount. An unavailable policy or an older additive withdrawal quote
cannot confirm an included fee. The full-amount pricing switch remains off
by default. No rule or switch changes when you open these screens.

Revenue reads `GET /api/v1/admin/wallets/revenue` from Wallet. Locally, use a
loopback Wallet origin with the private `local` profile and configure the
dashboard operator in Vite. Use the existing provisioned revenue
currencies. The proxy strips browser identities. Deployed environments must
supply a trusted administrator principal to Wallet. No internal reporting or
posting endpoint is exposed through the new route.

Apply a currency code, a category or both to filter lifetime totals. Each
subtotal already includes the displayed categories. Historical fees retain
their original category. A calculation, pending charge, hold or waiver adds
no revenue. Verified reversals offset the original category. Missing or
conflicting evidence makes the report unavailable. Use the displayed
reference to trace the request before refreshing.

Exchange history shows the quote separately from actual trades and rounding
receipts. Deposit details show gross funding and net Wallet credit. Transfer
details retain the original payout instruction after a refund. Older records
remain readable without inferring an included fee from missing pricing.

Fee configuration creation and activation do not have idempotency keys. If a
response is lost, the dashboard retains the request in the current browser tab
and asks the operator to inspect current configurations before another write.
An activation must not be automatically repeated: another operator may have
changed the active rule. Session storage must be available to perform these
writes; closing the tab may discard its recovery information.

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
sh tests/integration-fees/run.sh
```

The test runner creates an isolated Compose project and removes its containers
and volumes when finished. It does not use the services' normal databases.

## Data and security

User records, balances, offers, and fee configurations are real service data. The dashboard and these
administrative/internal service endpoints currently have no authentication or
authorization. The Vite development and preview servers bind to loopback and
proxy only the routes used by this feature; this is a local development bridge,
not a secure production gateway. Do not expose it to untrusted networks or use
it with production data. A properly authenticated and authorized admin gateway
is required before deployment. A static `dist/` deployment also needs such a
gateway; the local Vite proxy is not part of the built frontend.

### Exchanges

Under **Transactions → Exchanges**, an operator selects a user, searches live
marketplace offers, orders the selected offers, and requests an expiring quote.
The quote shows source-currency coverage and shortfall, rates, and the selected
user's per-leg fees. Confirming starts settlement and shows a success notification
for full settlement or a warning for other outcomes. You can request another
quote as soon as the submission request returns. Find and refresh the exchange
in **Needs Review → Exchange history**.

Matching checks receiving wallets before quoting and again on confirmation.
If Matching declines the request, the warning identifies the receiving
currency, the affected offer where applicable and a trace reference. After
correcting the issue, choose **Review quote** again or, for an unexpired
quote, **Confirm exchange**. An explicit retry uses the original confirmation
key. A declined request creates no exchange.

The browser saves each confirmation before sending it. Open a pending exchange
in **Exchange history** and choose **Resume settlement** when the browser has
its original confirmation. After an uncertain submission, open the saved quote
from the notification or search by its quote ID to **Retry confirmation** with
the original idempotency key. **Transactions** shows recorded transaction details.

If Matching confirms that the exact quote expired unused (`QUOTE_EXPIRED_UNUSED`),
the dashboard clears that pending confirmation and prompts you to request a new
quote. A timeout, a generic conflict or the browser clock alone cannot establish
that outcome. An accepted confirmation can still be replayed with the original
key after quote expiry.

Transaction details and exchange legs show both participants' recorded fees
using Settlement's internal admin endpoint. A missing fee is shown as unavailable,
not zero. The calculation-history link searches Fee Revenue by transaction ID.
User details default to **Available Balance** in **Wallet history**. Each tab
shows all movements affecting that balance. A reservation is **OUT** of Available
and **IN** to Reserved. A release is **OUT** of Reserved and **IN** to Available.
The **Balance** column shows the selected balance in the row's currency immediately
after the movement. It shows **Unavailable** if Wallet cannot verify the historical amount.
User details also allow profile updates using the
selected user's local identity header; email updates remain unavailable. These
internal reads and placeholder identity headers require an authenticated and
authorized admin gateway before deployment.

Set `MATCHING_API_URL` to the Matching service origin when it differs from the
local default, `http://127.0.0.1:8084`, and restart the dashboard development
server after changing it. User, Wallet, Offer, Matching, Settlement, and Fee
services must be available for the complete exchange flow.

### Transactions

The Transactions screen searches Settlement's internal admin API by participant
user ID, status and creation time, and shows the recorded status history for a
selected transaction. The API does not currently provide reference or transaction
ID search, or currency fields in its transaction response.

Set `SETTLEMENT_API_URL` to the Settlement service origin and restart the
dashboard development server. The default is `http://127.0.0.1:8085`, which
also matches the default `FEE_API_URL`; assign distinct local ports to these
services and configure both URLs to match. These internal endpoints and the
development proxy are for trusted local use, not production authentication.

### Needs Review

Under **Transactions → Needs Review**, use **Unresolved cases** to find a leg by
batch, Settlement transaction or original match ID. The offer link filters the
queue by offer ID. Opening an unrelated match manually clears that filter. The queue shows the
last recorded evidence. Open a case to see its hold reason, original financial
references, exact amounts by currency, and investigation and recovery history.
Refresh the case to retrieve the current details.

Matching supplies the next permitted action or explains why the case is held.
Check the match, amount, currency and effect before confirming each action.
Moving an interrupted dispatch to review moves no funds. Stopping a quoted
settlement before dispatch leaves the hold in place. Reconciliation records
a settlement that Wallet already posted.

Recovery can cancel an uncertain reservation, resolve an Offer claim or
resume an interrupted release. After transaction creation, compensation
requires a verified Wallet fence and zero retained fees. It resolves the
claim and returns only the matcher's hold. An inactive maker claim remains
protected for separate review. Wait for a confirmed release or confirmation
that nothing was reserved. After a lost reply, refresh the evidence and use
the displayed reference to trace the request. Each retry needs confirmation.

In **Exchange history**, filter by user and **Operational outcome** or look up
an exchange ID. **Recorded execution** can still show a hold after funds
were returned. **Requires review** includes pending recoveries and excludes
completed recoveries unless another leg still needs review. **Settled**
includes verified settlements. Open an exchange to see individual outcomes,
any audited state before verification, the original quoted shortfall,
settlement totals and leg fees. **Refresh status** updates the details and
filtered list together.

With enhanced Matching responses, **Target** measures the quoted or direct
target currency. **Original request** measures coverage of the customer's
source budget for a quote. A fully settled 50 CAD quote can cover just
50,000 NGN of a 100,000 NGN request. **Outside the quote** includes any
rounding remainder. **Quoted but unsettled** covers the outstanding portion
inside the quote. **Total unfulfilled** includes both. Direct requests have
only a target. All settlement figures are gross, before fees.

Open work has provisional amounts. Only an offer marked **Funds returned**
confirms a release. **No funds reserved** and **Settlement verified** describe
different outcomes. A single offer can show a confirmed return even when the
original execution remains pending. Submission notices use the same current
outcome. Older Matching versions retain the original history and notice format.

For private local case review, start Matching with the `local` Spring profile,
`MATCHING_OPERATIONS_CASES_ENABLED=true`, and a loopback HTTP listener. Set
`MATCHING_API_URL` to that loopback origin. Vite supplies
`ADMIN_USER_ID` as `X-Admin-User-Id` for case reads and
the allowlisted operator actions. Commands require same-origin, bodyless
POSTs. Matching checks
whether the configured operator may recover the case. Hold reasons and case
history come from Matching's stored records and are available with recovery
disabled. To add an investigation locally, call
Matching's `POST /internal/matching/operations/exchange-cases/{matchId}/investigations`
with `X-Admin-User-Id`. A shared deployment requires a trusted admin gateway
to authenticate and authorize case reads and recovery writes.
