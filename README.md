# P2P Admin Dashboard

A React and TypeScript dashboard for the P2P platform's operations team.

## Administrator sign-in

For daily development use [the unified Docker Compose suite](../docs/authentication/localhost.md) at [admin.localhost](https://admin.localhost:8443/). The suite serves the built Dashboard with permission-controlled Fee history and read-only Fee settings.

The built application uses the [Gateway session contract](../docs/authentication/README.md).
Run `npm run build` and serve `dist/` on the registered dashboard HTTPS origin.
The host must serve the application for `/`, `/account` and dashboard links.
Send these exact requests to the same project's Gateway before falling back to the application.

| Method | Path |
| --- | --- |
| GET | `/api/v1/session` |
| GET | `/oauth2/authorization/admin-gateway` |
| GET | `/login/oauth2/code/admin-gateway` |
| POST | `/logout` |
| GET | `/signed-out` |

Keep cookies, form bodies and redirect parameters intact. Never log their
values. The Gateway must see the registered HTTPS origin. The ordinary Compose
setup for this flow is tracked in [API #160](https://github.com/finark-p2p-infra/API/issues/160).
Standalone Vite preview has no authenticated Gateway and will show an unavailable session.

1. Choose **Sign in**. Enter credentials only on the matching Identity origin.
2. **My account** shows verified roles and permissions. The ordinary build
   keeps business pages closed. Direct links show **Page unavailable** without
   contacting a business service.
3. Open a second tab. Choose **Account menu → Sign out** in the first.
   Both tabs should discard the account. Complete any pending sign-out on
   the Gateway page. Reload to verify the session ended.

Visible sessions are checked every 30 seconds and when the tab becomes
visible again. These checks do not extend the Gateway's idle deadline.
An expired session returns to sign-in. **Session unavailable** hides the
account until a successful recheck. Use **Try again** after recovery.

Run `npm run typecheck` and `npm test` to verify the application. For the
focused boundary tests use `node --test tests/session-api.test.mjs tests/dashboard-fetch-interceptor.test.mjs`.

## Deposit review and creation

Once the [Deposit overlay](https://github.com/finark-p2p-infra/API/blob/main/docs/authentication/deposit-access.md#private-https-routing)
is approved and active, sign in to the `fee-history-verification` build. The ordinary build keeps
Deposit pages closed. The signed-in workspace uses the bundled Commons currency catalogue.

| Current permission | Available reads |
| --- | --- |
| `deposit.records.read` | Open **Deposits** at `/deposits`, filter by status, page through 20 records at a time and look up a deposit by ID. |
| Both `deposit.records.read` and `deposit.payment-history.read` | Open **View payment history** on a provider deposit to read stored events in receipt order. |

The history grant alone gives no page access. **Refresh status** reloads the saved deposit.
It never asks a provider for a new status or checks a Wallet receipt.

### Manage a deposit

After [management routing is activated](https://github.com/finark-p2p-infra/API/blob/main/docs/authentication/deposit-administration.md#phase-13e-gateway-and-local-https),
sign in again. Open **Deposits**, then **View**. Each action also requires the records read grant
and current evidence from Deposit.

| Permission | Action |
| --- | --- |
| `deposit.records.approve` | On a pending manual deposit created by another known administrator, enter the exact gross amount and confirm receipt before approving the net Wallet credit. |
| `deposit.records.reject` | Give a reason and confirm rejection of a pending manual deposit. |
| `deposit.payment.check` | **Check payment status** asks the original simulator about an unresolved collection. A verified success can initiate the first Wallet credit. |
| `deposit.wallet-credit.check` | **Check Wallet credit** looks for the original receipt. It can complete the deposit without posting another credit. |
| `deposit.wallet-credit.recover` | Review the eligible record version, original reference and terms. Enter a reason and confirm that the payment has not been reversed. A resume requires fresh confirmation. |

Keep the tab open after a lost decision response. Return as the same administrator and choose
**Check deposit status**. If still pending, **Retry same request** preserves the original key
and terms. If already decided, review the evidence before acknowledging it. For a lost enquiry
or recovery response, refresh the saved record before taking any further action. No command is
automatically retried. Keep private customer information out of notes and reasons.

### Create a deposit

After [Gateway and HTTPS activation](https://github.com/finark-p2p-infra/API/blob/main/docs/authentication/deposit-creation.md#phase-12f-gateway-and-local-https),
choose **Deposits → Create deposit**. The verified administrator needs `deposit.records.create`, customer
profile reads, Wallet balance reads and Fee pricing previews. Use an active test customer and Wallet.
Review the gross amount, included fee and net credit. A manual instruction accepts an optional bank
reference and stays pending. Only a verified simulated payment can start automatic credit.

Simulation defaults to off. For isolated tests use `VITE_DEPOSIT_SIMULATION_ENABLED=true` with the
verification build or `--build-arg DEPOSIT_SIMULATION_ENABLED=true` with the Dashboard Dockerfile.
Enable simulation separately in Deposit. Never send a provider, scenario, outcome, actor or proof.

Keep this tab open after an interrupted submission. **Retry same request** restores the original
terms and key for the same administrator, including after a reload. If the price changes, preview
again and confirm the new amounts. Check recorded payment history before taking further action.

Run `node --test tests/admin-deposit-creation.test.mjs tests/deposits-api.test.mjs tests/session-navigation.test.mjs` for request,
permission and rendering checks. Verify that switching records, losing permission or signing out
during a slow lookup discards the previous response.

## Read-only Transfer and withdrawal review

After [Transfer routing](https://github.com/finark-p2p-infra/API/blob/main/docs/authentication/transfer-access.md#private-https-routing)
is activated, sign in to the `fee-history-verification` build. The ordinary build keeps Transfers closed.

- With `transfer.records.read`, open **Transfers** at `/transfers`. Search by user ID, reference,
  status, currency and payout method. Select **View details** to review the masked recipient,
  payout, debit and refund evidence. **Refresh** reads the stored record.
- With both `transfer.records.read` and `transfer.payout-history.read`, choose **View payout history**
  for recorded events in receipt order. Distinct deliveries may share a provider event ID.

The signed-in page uses the bundled currency catalogue. It cannot create or preview transfers,
check the provider, issue refunds or resume saved commands. The standalone rehearsal below
requires separately configured development services.

Run `node --test tests/transfers-api.test.mjs tests/session-navigation.test.mjs` for focused checks.

## Read-only Exchange access

The `fee-history-verification` build also supports the ten
[Exchange GET routes](https://github.com/finark-p2p-infra/API/blob/main/docs/authentication/exchange-access.md#administrator-reads).
Use the Gateway session behind the HTTPS proxy. The Exchange overlay requires separate local activation.
The ordinary build keeps these pages closed. Standalone Vite does not supply a session.

| Page | Required permission | Optional reads |
| --- | --- | --- |
| Offers · `/offers` | `exchange.offers.read` | `exchange.capacity.read` enables capacity and completed matches |
| Exchanges · `/transactions/exchanges?batchId=…` | `exchange.batches.read` | Case links require `exchange.cases.read`. Leg fees require `exchange.fees.read` |
| Exchange cases · `/transactions/review?matchId=…` | `exchange.cases.read` | Includes the case evidence and paged audit history |
| Transactions · `/transactions?transactionId=…` | `exchange.transactions.read` | Includes status history. Participant fees require `exchange.fees.read` |

Omit the query to open a list. Each permission comes from the current session. A refusal hides the
affected view and rechecks the session. A changed grant, tab suspension or logout discards the previous
workspace. Missing fee snapshots display as unavailable. The signed-in pages never look up customer
profiles, replay saved commands or expose investigation and recovery actions. The development
rehearsal described later uses a separate local proxy.

Run `node --test tests/exchange-reads.test.mjs tests/session-navigation.test.mjs` for alias, access and panel checks.

## Fee history, simulator and settings verification

[Fee history](https://github.com/finark-p2p-infra/admin-dashboard/issues/34)
and [Fee settings](https://github.com/finark-p2p-infra/fee-revenue-api/issues/28)
use the Gateway session. The Fee-enabled build reads the currency catalogue from
the exact Commons starter JAR selected by Fee's POM. Run the installer from the
workspace root when that revision changes. Local builds require `unzip`.
Docker extracts the same resource in a separate build stage.

```sh
(cd .. && sh p2papp-commons/install-local.sh fee-revenue-api --docker)
out=$(mktemp -d)
npm run build -- --mode fee-history-verification --outDir "$out"
```

Serve the output on the registered HTTPS origin. Use Gateway's matching
verification profile. The base localhost profile permits the following Fee
reads. Serve the app for both page URLs. Keep request
queries and credentials out of logs.

| Page | Required permission for each read | Gateway GET path |
| --- | --- | --- |
| `/fees/history` | `fee.history.read` | `/api/v1/admin/fees/calculations` |
| `/fees/settings` | `fee.config.read` | `/api/v1/admin/fees/configs` |
| `/fees/settings` | `fee.rounding.read` | `/api/v1/admin/fees/rounding` |

- Sign in with `fee.history.read`. Choose **Fee history**, select a reference
  type and enter a synthetic reference UUID. Check the exact amounts, details
  and pages of 20 sorted by calculation time, newest first.
- Open **Fee settings** with each settings permission separately. Only the
  granted section should appear or send a request. With both, filter rules by
  currency, expand a rule to check exact bounds and verify the rounding status
  and version. A failed read must leave the other section usable.
- With no settings permissions, check that the link is hidden, direct
  entry shows **Page unavailable** and no settings request is sent. History
  access is independent. Role names alone grant no access.
- Change the search, withdraw the permission or sign out during a slow lookup.
  Previous results must stay hidden once the session changes. An unavailable
  service offers **Retry**.

### Fee Simulator

Enable the [administrator preview routes](../docs/authentication/fee-previews.md)
on the HTTPS stack and sign in again. Open **Fee Simulator** at `/fees/simulator`.
Visibility follows the current session. Operations needs no history or settings
access. Previewing proposed rules remains a separate action in Fee settings.

| Operation | Required permission | Gateway POST path |
| --- | --- | --- |
| Deposit, Send, Withdrawal | `fee.pricing.preview` | `/api/v1/fees/preview` |
| Offer creator, Matcher | `fee.participant.preview` | `/api/v1/fees/settlements/participant-preview` |

- Check the debit, fee, net amount, currency and active configuration ID and
  version. Funding also shows a calculation ID and time. Participant previews
  use distinct currencies and deduct the fee from the gross receipt.
- Edit an amount while a request is pending or leave the session. A previous
  estimate must never reappear. A missing rule must show as unavailable.
- A lost response may still leave a funding calculation. There is no automatic
  retry. Each new funding preview can create a new ID. Neither preview moves
  funds or locks a price.

### Administrator changes

[Fee #29](https://github.com/finark-p2p-infra/fee-revenue-api/issues/29) uses the
[optional HTTPS command routes](../docs/authentication/fee-admin-writes.md#local-routing).
The Gateway and Identity grants must both be enabled for the approved environment.
Fresh sign-in is required after new grants. Never send administrator IDs or tokens manually.

| Action in Fee settings | Required grants |
| --- | --- |
| Preview proposed terms | `fee.config.preview` |
| Save a draft | `fee.config.create` |
| Review a draft and approve it | `fee.config.read` and `fee.config.activate` |
| Change the rounding charge | `fee.rounding.read` and `fee.rounding.update` |

- The editor preserves the submitted decimal strings. Fee calculates the preview.
  A different authorized administrator must approve a draft. Check the exact
  predecessor in the confirmation dialog. Only a draft can be activated.
- After a lost creation reply, reopen **Review pending draft** in the same
  tab and account. **Retry original submission** resends the saved terms and
  key. A receipt confirms creation only. Check the list for current status.
- Interrupted approvals and rounding changes require new reads. Review the
  recorded decision and audit evidence. Never infer success from a matching
  value alone. Review a new confirmation before any subsequent PATCH.
- A permission refusal rechecks the session. Account changes discard the
  previous view. The tab stores pending commands separately by account and
  origin and keeps the CSRF token in memory.

Run `node --test tests/session-navigation.test.mjs tests/fee-commands.test.mjs tests/fees-api.test.mjs`
for focused checks. Run `sh tests/integration-fees/run.sh` for the disposable Fee
and PostgreSQL contract suite. It opts into isolated test grants for separate
creators and approvers. Full browser sign-in through the real Gateway is a
separate [integration check](../docs/authentication/fee-admin-writes.md#verification-and-rollback).

## Existing loopback business rehearsals

The following development and performance commands retain the existing
synthetic operator and local service proxies. Use them only for isolated
business rehearsals. These screens are excluded from the built application.

Use Node.js 20.19 or later in the Node 20 line, or Node.js 22 or later,
and npm. Install dependencies with `npm install` in this directory.

**Before starting local Compose**, set `ADMIN_USER_ID` to the development
operator's UUID in `admin-dashboard/.env.local`. The local gateway and Vite
must use the same UUID. Follow the [workspace setup guide](../docs/operations/full-amount-rehearsal.md)
for prerequisites and database preparation. Stop any standalone PostgreSQL
containers that use the same volumes. Create empty volumes only on a fresh
machine.

From the API workspace root, start the intended services with Docker Compose.

```sh
# Original local rehearsal
docker compose -f compose.rehearsal.yml up -d --build --wait

# Performance
docker compose -f postman-performance-testing/compose.yml up -d --build --wait
```

Start the corresponding dashboard from `admin-dashboard/`. Check the environment
shown in the header before submitting requests. Each dashboard requires its
own loopback address and port.

| Command | Dashboard | Service ports | Header |
| --- | --- | --- | --- |
| `npm run dev` | `http://127.0.0.1:5173` | 8080–8087 | Full amount · Local |
| `npm run dev:performance` | `http://127.0.0.1:5174` | 19080–19087 | Full amount · Performance |

The eight local proxy defaults are in `proxy-defaults.json`. For each service,
a non-empty `*_API_URL` override takes precedence over that file. Vite applies
environment values before `.env.[mode].local`, `.env.[mode]`, `.env.local`,
and `.env`, in that order. An empty value uses the local default. Development
permits loopback HTTP overrides outside the performance range. The performance
launcher supplies and validates all eight performance addresses. Restart Vite
after configuration changes. The full-amount controls and their additional
proxy routes are disabled for preview and production builds.

### Dashboard operator

For `npm run dev`, check that a shell override does not replace
`ADMIN_USER_ID` from `.env.local`. Restart the gateway and dashboard after
changing the operator. This single setting covers Fee, Offer, Deposit,
Transfer and Matching.
The proxy uses the UUID only for supported requests to loopback services.
Each API keeps its own identity headers and permission checks. Customer
actions still use the selected customer. Keep the dashboard private and use
an authenticated gateway for shared deployments.

`npm run dev:performance` reads `adminUserId` from the workspace's
`postman-performance-testing/environments/performance.postman_environment.json`
and sets `ADMIN_USER_ID` for that process. It leaves `.env.local` unchanged.

### Full-amount testing

Use synthetic customers only. Both standard dashboards support full-amount
testing and simulated payouts. The examples below use a fresh stack's initial
pricing. Check **Fees → Fee Settings** for existing rules before testing.
Keep unresolved requests in their original dashboard tab. Each origin has its
own browser storage and service data. Stopping Vite with Ctrl+C leaves the
services and records intact.

1. Create test users with active wallets in both currencies. Preview each
   deposit and confirm its gross amount, included fee and net Wallet credit.
   An operator verifies the gross amount separately before approval.
   For example, a 100 CAD deposit credits 99 CAD under the initial policy.
   When creating an offer, review the creator’s debit, fee and net receipt
   for the largest permitted match. The selected version applies per match.
   Several partial fills can incur the same flat fee several times.
2. In **Transactions → Exchanges**, choose a funded customer, enter a budget,
   find offers and select them in execution order. Fix each row's send or
   receive amount, or choose **Use remaining budget** for one row. Editing
   any amount clears that choice. Review the principal, proposed rounding,
   total debit, net receipt and unspent amount before confirming.
3. With enough capacity at 1,054 NGN per CAD and a 20,000 NGN budget,
   the automatic row buys 18.97 CAD and proposes 5.62 NGN in rounding.
   A manual 18.97 CAD selection leaves 5.62 NGN unspent. With **Use remaining budget**
   and collection enabled for the quote, Matching collects the authorized
   charge once all offers settle. With collection off, the customer keeps it.
   **Transactions → Needs Review → Exchange history** shows the confirmed amount.
   Refresh a pending result before using **Reconcile rounding charge**. If the charge
   was waived, use **Release rounding hold** when available.
4. In **Transfers**, open **Test transfer or withdrawal** with a funded wallet.
   Choose **Self-withdrawal** or **Third-party transfer**. Preview the total
   debit, included fee and payout. Both destinations are synthetic. For a
   100 CAD transfer with a 2 CAD fee, the recipient gets 98 CAD. Select
   **Simulate payout decline** before preview to exercise a definitive
   failure. Use **Refund** when Transfer reports eligibility. An approved
   refund restores the original 100 CAD, including the fee.
5. Use **Fees → Revenue** to reconcile confirmed movements by currency and
   category. Creating or activating fee rules uses the configured dashboard
   operator. Calculation history is available only in the authenticated
   verification build. Vite does not proxy the protected read.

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

Offer previews use eight decimal places for rates. Fee values allow 13 whole
digits and six fractional digits. Flat fees, monetary limits and preview
amounts must also fit the selected currency's precision. Rates above 100%
are valid. For example, a 120% fee capped at CAD 10 leaves CAD 90 on CAD 100.
Fee rejects the same calculation on CAD 10 because the net must be positive.
Zero pricing cannot have a positive minimum.

### Deposits and transfers in the standalone development rehearsal

The following instructions cover the isolated development rehearsal only. Its placeholder
headers cannot authorize operations on the protected Deposit API.

The local stack supplies Deposit at `http://127.0.0.1:8082` and Transfer at
`http://127.0.0.1:8087`. Use `DEPOSIT_API_URL` and `TRANSFER_API_URL` only for
custom development ports. For admin actions the proxy sends the dashboard operator
as `X-User-Id` with the `ADMIN` role to Deposit and as `X-Admin-Id` to Transfer.
Deposit payment history and status enquiries use `X-Admin-User-Id` with the same
role. These are local identity placeholders. The proxy accepts only bodyless
history GET and status check POST requests for those two operator routes.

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

Under **Deposits → Create Deposit**, select a payment source, active user and
wallet. **Manual** is the default and requires review before credit. **Provider**
requests an automatic simulated collection in an isolated setup. Enable simulation
in Deposit first. The dashboard cannot choose the provider or dictate its outcome.
The browser session retains the original source, amount, pricing and key if the
response is lost. Use **Retry same request** to recover the original result.

For provider deposits, **View payment history** reads saved events in delivery
order. **Check payment status** can discover a confirmed collection and initiate
the first Wallet credit. If the collection succeeded but the credit is pending,
use **Check credit status** to verify the original receipt. A definitive provider
refusal ends that deposit. A new attempt requires a new deposit.

Transfers and withdrawals share a list with service-provided refund eligibility.
Payouts are simulated. A processing status means the payout is still unconfirmed.
Choose **View details** for the masked recipient, accepted amounts, original payout
attempt and separate Wallet debit and refund evidence. **View payout history**
shows stored events in receipt order, even if no attempt exists. Opening or
refreshing the history never checks the provider. **Check payout status** asks
Transfer to check an eligible unresolved attempt without submitting it again.
The local proxy forwards these two bodyless routes with the configured
`X-Admin-User-Id` placeholder. The secured Transfer API rejects these command requests.
An operator can refund an eligible failed transfer but cannot resend a payout.
After a lost refund reply, refresh the transfer. **Resume refund** continues the
original Wallet operation when Transfer permits it. **Resume withdrawal request**
and **Resume transfer request** repeat the original instruction with its
saved price, recipient and key. A confirmed price change before acceptance
requires a fresh preview. An uncertain result keeps the saved request.
Before upgrading, reconcile unresolved refunds from older Transfer versions because
the new refund-intent state cannot infer prior uncertain outcomes. Real payout
providers require durable payout idempotency and reconciliation before use.
Refund reasons are not yet stored in a durable operator audit history.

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
(`/offers/new`), and **Find offers** (`/offers/discover`). The list starts
with all statuses. **Exclude cancelled** and **Exclude expired** work
independently with the user ID and status filters. Offer applies them before
counting and paging. Selecting an excluded status returns no results.
Creating an offer requires active
wallets in both currencies for settlement. It reserves the user's sending funds
and becomes available for customers to select. Turn on **Expire automatically**
to require a future date and time or leave it off for an open-ended offer.
Cancellation requires an operator reason. Both cancellation and expiry stop
new matches. Funds stay reserved until a separate recovery returns eligible
funds to the owner. Find offers uses the live marketplace
for the selected user and collects an ordered selection in the current screen.
Results are indicative and do not reserve funds or offer capacity. To review a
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
the user's offers and wallet. An exact retry can confirm a committed offer
after expiry without reopening it. Admin cancellation does not replay a completed response. When
its result is uncertain, check the current offer status and use only the saved
key and reason for an explicit retry. Keep the tab and its session storage
available while reconciling either operation.

On an inactive offer, **Fund recovery** shows the Offer service's eligible,
protected, and confirmed recovered amounts. The current available Wallet
balance is shown separately. Starting recovery uses the saved request key
and the service determines the eligible amount. Check a pending operation
by its ID and resume that operation if Wallet confirmation is still pending.

For local recovery, use a loopback `OFFER_API_URL` and set `ADMIN_USER_ID`
to your test operator's UUID. The Vite proxy sets `X-Admin-User-Id` for the
admin list, cancellation and the four recovery requests. Writes must come
from the same origin. For shared deployments, use an authenticated
gateway that checks operator permissions and applies origin or CSRF controls to writes.

### Fee Settings

The rehearsal **Fees** group includes **Fee Settings** (`/fees`), **Create fee**
(`/fees/new`) and **Revenue** (`/fees/revenue`). The configuration list uses
service-side filters and pagination. **Offer creator** and **Matcher** rules
apply once per settled match in the selected receiving currency. Historical
transaction rules are read-only. Deposit, withdrawal and transfer prices
are independent and use the currency of the gross amount.

Choose a percentage or flat amount and a future effective date. **Preview fee**
tests the proposed terms with Fee before saving. This preview creates no
record or price lock. **Save draft** creates a version for that fee type and
currency. Activation can replace an existing active version only after the
new effective time. To return a price to zero, save and activate a zero rule.
Creator, matcher and ordinary transfer prices start at zero. Activate a paid
version for new instructions without restarting the services. Existing
accepted offers and locked exchange quotes retain their reviewed prices.
The creator preview sends only the selected customer header and proposed
gross amounts to `POST /api/v1/fees/settlements/participant-preview`.

**Collect rounding charge** starts On. Changes affect new quotes and leave
existing decisions intact. Review the setting and version before confirming.
If a change conflicts or its result is unknown, the dashboard checks the
current setting before another edit. The proxy supplies `X-Admin-User-Id`
for draft previews, writes and rounding reads.

In the [authenticated Fee history page](#isolated-fee-history-verification),
use the transaction ID and **Exchange participant fees** reference type.
The dashboard shows participant IDs and roles when recorded.
Legacy or non-participant records may not include those fields.

### Funding and confirmed revenue

Deposit, withdrawal and transfer rules have separate tabs. Choose an active rule to
preview its included fee and net amount. A preview records a calculation in
Fee without moving money. The dashboard verifies the version, currency and
gross amount. An unavailable policy or an older additive withdrawal quote
cannot confirm an included fee. The selected service stack controls pricing.
Opening these screens leaves existing rules and switches unchanged.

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

The signed-in Dashboard requires the Gateway session and service-side permission checks.
The standalone Vite rehearsal uses local actor placeholders. Secured services require
their own verified credentials and can reject rehearsal calls. Keep the Vite proxy
on loopback and use synthetic data. The built frontend excludes that proxy.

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
using Settlement's internal admin endpoint. A missing fee is shown as unavailable.
Authorized administrators can search for that transaction ID separately in
[Fee history](#isolated-fee-history-verification).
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

The local proxy routes Settlement to `http://127.0.0.1:8086` and Fee to
`http://127.0.0.1:8085`. If you override `SETTLEMENT_API_URL` or `FEE_API_URL`,
keep their ports distinct and restart Vite. Use these endpoints only for
trusted local development.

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

For local case review, Vite supplies
`ADMIN_USER_ID` as `X-Admin-User-Id` for case reads and
the allowlisted operator actions. Commands require same-origin, bodyless
POSTs. Matching checks
whether the configured operator may recover the case. Hold reasons and case
history come from Matching's stored records and are available with recovery
disabled. The standard gateways do not expose Matching's investigation
creation route. A shared deployment requires a trusted admin gateway
to authenticate and authorize case reads and recovery writes.
