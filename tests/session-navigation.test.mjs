import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

/** Load each build's route catalogue and the independently authorized payout panel without a proxy. */
async function routesFor(mode) {
  const server = await createServer({
    mode, configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
    define: { __FEE_CURRENCIES__: JSON.stringify(mode === 'fee-history-verification'
      ? { currencies: ['CAD', 'NGN'], minorUnits: { CAD: 2, NGN: 2 } } : null) },
  });
  after(() => server.close());
  const { AppRoutes } = await server.ssrLoadModule('/src/app/routes.tsx');
  const { ColorModeProvider } = await server.ssrLoadModule('/src/shared/theme/ColorModeContext.tsx');
  const { FeeApiError } = await server.ssrLoadModule('/src/features/fees/api/feesApi.ts');
  const { AdminReadAccess } = await server.ssrLoadModule('/src/shared/http/AdminReadAccess.tsx');
  const { default: PayoutHistory, PayoutSummary } = await server.ssrLoadModule('/src/features/transfers/components/PayoutDetails.tsx');
  return { AppRoutes, ColorModeProvider, FeeApiError, AdminReadAccess, PayoutHistory, PayoutSummary };
}
const verification = await routesFor('fee-history-verification');
const ordinary = await routesFor('production');
const exchangeLinks = {
  '/offers': 'exchange.offers.read', '/transactions/exchanges': 'exchange.batches.read',
  '/transactions/review': 'exchange.cases.read', '/transactions': 'exchange.transactions.read',
};

/** Render the real workspace and check that signed-in links require the exact grants for that build. */
function workspace(path, roles, permissions, { AppRoutes, ColorModeProvider } = verification, client = new QueryClient()) {
  const session = {
    account: { id: '00000000-0000-4000-8000-000000000001', email: 'admin@finark.test', accountType: 'ADMIN' },
    roles, permissions, csrf: 'private-test-form-value',
  };
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(ColorModeProvider, null, createElement(MemoryRouter, { initialEntries: [path] },
      createElement(AppRoutes, { session, signOut() {}, recheck() {} })))));
  client.clear();
  assert.match(html, /aria-label="Account menu"/);
  assert.match(html, /href="\/account"/);
  assert.doesNotMatch(html, /private-test-form-value|href="\/(?:fees(?!\/(?:history|settings|simulator|revenue)")|offers\/|deposits\/(?!new")|transfers\/)/);
  assert.equal(html.includes('href="/users-wallets"'), permissions.includes('user.profiles.read') && AppRoutes === verification.AppRoutes);
  assert.equal(html.includes('href="/transfers"'), permissions.includes('transfer.records.read') && AppRoutes === verification.AppRoutes);
  assert.equal(html.includes('href="/deposits"'), permissions.includes('deposit.records.read') && AppRoutes === verification.AppRoutes);
  for (const [path, grant] of Object.entries(exchangeLinks)) {
    if (!permissions.includes(grant) || AppRoutes === ordinary.AppRoutes) assert.ok(!html.includes('href="' + path + '"'));
  }
  if (!permissions.some(p => ['fee.pricing.preview', 'fee.participant.preview'].includes(p))) {
    assert.doesNotMatch(html, /href="\/fees\/simulator"/);
  }
  if (!['fee.config.read', 'fee.rounding.read', 'fee.config.preview', 'fee.config.create']
    .some(permission => permissions.includes(permission))) {
    assert.doesNotMatch(html, /href="\/fees\/settings"/);
  }
  if (!permissions.includes('wallet.revenue.read')) assert.doesNotMatch(html, /href="\/fees\/revenue"/);
  if (!permissions.includes('fee.history.read')) assert.doesNotMatch(html, /href="\/fees\/history"/);
  return html;
}

test('administrators see only their granted Wallet panels and Finance never needs profiles', () => {
  const reads = ['wallet.balances.read', 'wallet.ledger.read'];
  const finance = workspace('/wallets', ['FINANCE_ADMIN'], reads);
  assert.match(finance, /Customer ID/);
  assert.doesNotMatch(finance, /Create wallet|Create customer|users-wallets/);
  assert.match(workspace('/wallets', [], ['user.profiles.read']), /Page unavailable/);
  const create = ['user.profiles.read', 'user.profiles.create', 'wallet.accounts.create', ...reads];
  assert.match(workspace('/users-wallets/new', [], create), /Wallet setup/);
  const id = '00000000-0000-4000-8000-000000000003';
  for (const grant of reads) {
    const client = new QueryClient();
    client.setQueryData(['user', id], { id, name: 'Test Customer', status: 'Active', email: 'test@example.test',
      kycStatus: 'NOT_STARTED', createdAt: '2026-01-01T00:00:00Z' });
    const page = workspace('/users-wallets/' + id, [], ['user.profiles.read', grant], verification, client);
    assert.equal(page.includes('Wallet balances'), grant === reads[0]);
    assert.equal(page.includes('Wallet history'), grant === reads[1]);
    assert.doesNotMatch(page, /Create wallet/);
  }
});

test('customer screens require exact independent grants and profile-only roles never open Wallet controls', () => {
  const root = '/users-wallets';
  const id = '00000000-0000-4000-8000-000000000003';
  const read = ['user.profiles.read'];
  const manage = [...read, 'user.profiles.create', 'user.profiles.update'];
  assert.match(workspace(root, ['SUPER_ADMIN'], []), /Page unavailable/);
  assert.match(workspace(root, [], manage, ordinary), /Page unavailable/);
  assert.doesNotMatch(workspace(root, ['COMPLIANCE_ADMIN'], read), /Create customer|Create wallets/);
  assert.match(workspace(root, [], manage), /Create customer/);
  const form = workspace(root + '/new', [], manage);
  assert.match(form, /Create user/);
  assert.doesNotMatch(form, /Wallet setup|Create wallets for this user/);
  for (const permissions of [read, manage]) {
    const client = new QueryClient();
    client.setQueryData(['user', id], { id, name: 'Test Customer', status: 'Active', email: 'test@example.test',
      kycStatus: 'NOT_STARTED', createdAt: '2026-01-01T00:00:00Z' });
    const detail = workspace(root + '/' + id, [], permissions, verification, client);
    assert.match(detail, /Test Customer/);
    assert.equal(detail.includes('>Update<'), permissions.includes('user.profiles.update'));
    assert.doesNotMatch(detail, /Wallet history|Create wallets|Available Balance/);
  }
});

test('a current grant enables just Fee history in the verification build', () => {
  const html = workspace('/account', ['FINANCE_ADMIN', 'AUDITOR'], ['fee.history.read']);
  assert.match(html, /FINANCE_ADMIN/);
  assert.match(html, /AUDITOR/);
  assert.match(html, /fee\.history\.read/);
  assert.match(html, /href="\/fees\/history"/);
  assert.match(workspace('/fees/history', [], ['fee.history.read']), /Fee calculation history/);
});

test('account-only administrators have a workspace without inferred grants', () => {
  const html = workspace('/account', ['SUPPORT_ADMIN'], []);
  assert.match(html, /SUPPORT_ADMIN/);
  assert.match(html, /Your access is limited to this account/);
  assert.doesNotMatch(html, /fee\.history\.read/);
});

test('unapproved deep links cannot mount a business page even with a role and permission', () => {
  for (const path of ['/deposits/new', '/users-wallets/123', '/offers', '/overview']) {
    assert.match(workspace(path, ['SUPER_ADMIN'], ['fee.history.read']), /Page unavailable/);
  }
});

test('a role, a similar permission or an ordinary build cannot open or advertise the read', () => {
  for (const html of [
    workspace('/fees/history?referenceId=private-selector', ['FINANCE_ADMIN', 'SUPER_ADMIN', 'AUDITOR'], []),
    workspace('/fees/history', ['SUPPORT_ADMIN'], ['fee.history.read.all']),
    workspace('/fees/history', ['FINANCE_ADMIN'], ['fee.history.read'], ordinary),
  ]) {
    assert.match(html, /Page unavailable/);
    assert.doesNotMatch(html, /href="\/fees\/history"|Find calculations|private-selector/);
  }
});

test('Operations previews current prices independently of settings, history and proposed terms', () => {
  for (const permissions of [['fee.pricing.preview'], ['fee.participant.preview'],
    ['fee.pricing.preview', 'fee.participant.preview']]) {
    const html = workspace('/fees/simulator', ['OPERATIONS_ADMIN'], permissions);
    assert.match(html, /href="\/fees\/simulator"/);
    assert.match(html, /Preview fee/);
    assert.equal(html.includes('Gross receive amount'), !permissions.includes('fee.pricing.preview'));
    assert.equal(html.includes('Gross amount'), permissions.includes('fee.pricing.preview'));
    assert.match(workspace('/fees/settings', ['OPERATIONS_ADMIN'], permissions), /Page unavailable/);
  }
});

test('only an exact simulator entitlement in the Fee build enables a link or direct visit', () => {
  for (const html of [
    workspace('/fees/simulator', ['SUPER_ADMIN'], []),
    workspace('/fees/simulator', ['FINANCE_ADMIN'], ['fee.config.preview', 'fee.pricing.preview.all']),
    workspace('/fees/simulator', [], ['fee.pricing.preview', 'fee.participant.preview'], ordinary),
  ]) {
    assert.match(html, /Page unavailable/);
    assert.doesNotMatch(html, /href="\/fees\/simulator"|Preview fee/);
  }
});

test('settings navigation and sections follow the two independent grants', () => {
  for (const permissions of [
    ['fee.config.read'], ['fee.rounding.read'], ['fee.config.read', 'fee.rounding.read', 'fee.history.read'],
  ]) {
    const html = workspace('/fees/settings', [], permissions);
    assert.match(html, /href="\/fees\/settings"/);
    assert.match(html, /Read only/);
    assert.equal(html.includes('Fee configurations'), permissions.includes('fee.config.read'));
    assert.equal(html.includes('Rounding charge'), permissions.includes('fee.rounding.read'));
    assert.equal(html.includes('Loading fee configurations'), permissions.includes('fee.config.read'));
    assert.equal(html.includes('Loading the rounding policy'), permissions.includes('fee.rounding.read'));
    assert.doesNotMatch(html, /Create fee|Activate|Preview|Revenue|Save changes|Collect rounding charge/i);
  }
});

test('history, role names, partial matches and ordinary builds never expose Fee settings', () => {
  const grants = ['fee.config.read', 'fee.rounding.read'];
  for (const html of [
    workspace('/fees/settings', ['SUPER_ADMIN'], []),
    workspace('/fees/settings', ['FINANCE_ADMIN'], ['fee.history.read']),
    workspace('/fees/settings', ['AUDITOR'], ['fee.config.read.all', 'fee.rounding.update']),
    workspace('/fees/settings', ['FINANCE_ADMIN'], grants, ordinary),
  ]) {
    assert.match(html, /Page unavailable/);
    assert.doesNotMatch(html, /href="\/fees\/settings"|Fee configurations|Rounding charge/);
  }
  for (const path of ['/fees', '/fees/new', '/fees/revenue', '/fees/history']) {
    assert.match(workspace(path, ['SUPER_ADMIN'], grants), /Page unavailable/);
  }
});

test('a failed rounding read hides stale policy data without hiding an empty configuration page', async () => {
  for (const status of [403, 503]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false } } });
    client.setQueryData(['fee-settings', {}, 0, 20], {
      content: [], number: 0, size: 20, totalElements: 0, totalPages: 0,
    });
    const queryKey = ['fee-rounding'];
    client.setQueryData(queryKey, { enabled: true, version: 13, changedBy: 'previous-actor', changedAt: '2026-12-01T00:00:00Z' });
    await assert.rejects(client.fetchQuery({ queryKey, queryFn: async () => {
      throw new verification.FeeApiError('private-failure', status);
    } }));
    const html = workspace('/fees/settings', [], ['fee.config.read', 'fee.rounding.read'], verification, client);
    assert.match(html, /No fee configurations match/);
    assert.doesNotMatch(html, /previous-actor|private-failure|Version 13|>Enabled<|>Disabled</);
    assert.match(html, status === 403 ? /permission to view the rounding policy/ : /load the rounding policy/);
    assert.equal(html.includes('>Retry<'), status === 503);
  }
});

test('creation and preview are individually granted and never follow a role or partial code', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: () => null } });
  try {
    const preview = workspace('/fees/settings', [], ['fee.config.preview']);
    assert.match(preview, />Preview fee</);
    assert.doesNotMatch(preview, /Create fee configuration|Loading fee configurations|Rounding charge/);
    const create = workspace('/fees/settings', [], ['fee.config.create']);
    assert.match(create, />Create fee configuration</);
    assert.doesNotMatch(create, /Preview fee|Read only|Loading fee configurations|Rounding charge/);
    const reads = workspace('/fees/settings', ['SUPER_ADMIN'], ['fee.config.read', 'fee.config.create.all']);
    assert.match(reads, /Read only/);
    assert.doesNotMatch(reads, /Create fee configuration|Review activation/);
    const ordinaryPage = workspace('/fees/settings', ['SUPER_ADMIN'], ['fee.config.create'], ordinary);
    assert.match(ordinaryPage, /Page unavailable/);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'sessionStorage', saved);
    else delete globalThis.sessionStorage;
  }
});

test('conditional updates require the matching read and change grants together', () => {
  assert.match(workspace('/fees/settings', [], ['fee.rounding.read', 'fee.rounding.update']), /Rounding charge/);
  assert.doesNotMatch(workspace('/fees/settings', [], ['fee.rounding.read', 'fee.config.activate']), /Change rounding/);
  assert.match(workspace('/fees/settings', [], ['fee.config.activate']), /Page unavailable/);
});

test('Wallet Revenue navigation and direct entry require the exact grant in the verified workspace', () => {
  const page = workspace('/fees/revenue', ['FINANCE_ADMIN'], ['wallet.revenue.read']);
  assert.match(page, /href="\/fees\/revenue"/);
  assert.match(page, /Fee revenue/);
  assert.doesNotMatch(page, /href="\/fees\/history"/);
  for (const grants of [[], ['fee.history.read'], ['wallet.revenue.read.all']]) {
    assert.match(workspace('/fees/revenue', ['SUPER_ADMIN'], grants), /Page unavailable/);
  }
  assert.match(workspace('/fees/revenue', ['SUPER_ADMIN'], ['wallet.revenue.read'], ordinary), /Page unavailable/);
});

test('Transfer navigation and direct entry use only the records permission in the signed-in business build', () => {
  const path = '/transfers?status=FAILED';
  const grants = ['transfer.records.read', 'transfer.payout-history.read'];
  for (const role of ['SUPER_ADMIN', 'FINANCE_ADMIN', 'OPERATIONS_ADMIN']) {
    const html = workspace(path, [role], grants);
    assert.match(html, /Find transfers/);
    assert.match(html, /This view is read-only/);
    assert.doesNotMatch(html, /Test transfer|Resume withdrawal|Confirm refund|Check payout status|View payout history/);
  }
  for (const role of ['COMPLIANCE_ADMIN', 'SUPPORT_ADMIN', 'AUDITOR', 'SUPER_ADMIN']) {
    assert.match(workspace(path, [role], []), /Page unavailable/);
  }
  for (const permissions of [[grants[1]], ['transfer.records.read.more'], ['transfer.read']]) {
    assert.match(workspace(path, ['SUPER_ADMIN'], permissions), /Page unavailable/);
  }
  assert.match(workspace(path, [], [grants[0]]), /Find transfers/);
  assert.match(workspace('/transfers/new', ['SUPER_ADMIN'], grants), /Page unavailable/);
  assert.match(workspace(path, ['SUPER_ADMIN'], grants, ordinary), /Page unavailable/);
});

test('payout history checks a separate permission and missing pricing stays distinct from a recorded zero fee', () => {
  const { AdminReadAccess, PayoutHistory, PayoutSummary } = verification;
  const item = { transferType: 'SELF_WITHDRAWAL', payoutMethod: 'INTERAC', payoutMode: 'SIMULATED',
    status: 'FAILED', amount: '12345678901234.1234', fee: '0', totalDebitAmount: '12345678901234.1234',
    currency: 'CAD', refundPending: true, refundEligible: true, maskedRecipient: 'T***' };
  for (const history of [true, false]) {
    const permissions = ['transfer.records.read', history ? 'transfer.payout-history.read' : 'transfer.payout-history.read.more'];
    const html = renderToStaticMarkup(createElement(AdminReadAccess, { service: 'Transfer', permissions, recheck() {} },
      createElement(PayoutSummary, { item, scale: 2 }), createElement(PayoutHistory, { item, disabled: false })));
    assert.equal(html.includes('View payout history'), history);
    assert.match(html, /Recorded fee · 0\.00 CAD/);
    assert.match(html, /Net payout instruction · 12345678901234\.1234 CAD/);
    assert.match(html, /Pricing breakdown · Unavailable/);
    assert.match(html, /Recipient · T\*\*\*/);
    assert.match(html, /Refund · Pending/);
    assert.doesNotMatch(html, /Confirm refund|Check payout status|Resume refund/);
  }
});

test('Deposit navigation and direct entry require the exact records grant in the verified build', () => {
  const path = '/deposits?depositId=00000000-0000-4000-8000-000000000090';
  const grants = ['deposit.records.read', 'deposit.payment-history.read'];
  for (const permissions of [[], [grants[1]], ['deposit.records.read.all'], ['deposit.read']]) {
    assert.match(workspace(path, ['SUPER_ADMIN'], permissions), /Page unavailable/);
  }
  assert.match(workspace(path, ['OPERATIONS_ADMIN'], grants, ordinary), /Page unavailable/);
  assert.match(workspace('/deposits/new', ['SUPER_ADMIN'], grants), /Page unavailable/);
  assert.match(workspace('/account', ['FINANCE_ADMIN'], grants), /href="\/deposits"/);
  assert.match(workspace(path, [], [grants[0]]), /Review queue/);
});

test('only complete creation grants expose the queue action and direct deposit entry', () => {
  const read = 'deposit.records.read';
  const required = ['deposit.records.create', 'user.profiles.read', 'wallet.balances.read', 'fee.pricing.preview'];
  for (const missing of required) {
    const denied = [read, ...required.filter(code => code !== missing), missing + '.all'];
    assert.doesNotMatch(workspace('/deposits', ['SUPER_ADMIN'], denied), /href="\/deposits\/new"/);
    assert.match(workspace('/deposits/new', ['SUPER_ADMIN'], denied), /Page unavailable/);
  }
  assert.match(workspace('/deposits/new', ['SUPER_ADMIN'], required, ordinary), /Page unavailable/);
  assert.match(workspace('/deposits', [], [read, ...required]), /href="\/deposits\/new"/);
  const form = workspace('/deposits/new', ['SUPER_ADMIN'], [read, ...required]);
  assert.match(form, /Create deposit/);
  assert.doesNotMatch(form, /Approve deposit|proof upload|Simulated pay-in/);
});

test('Deposit reads alone never restore a command or offer writes and gate provider history separately', () => {
  const id = 'abcdef01-0000-4000-8000-000000000010';
  const base = { depositId: id, userId: id, depositReference: 'MANUAL-1', proofFileUrl: 'https://proof.invalid/1',
    externalBankReference: 'BANK-1', amount: '12345678901234.1234', currency: 'CAD', createdAt: '2026-12-14T00:00:00Z',
    status: 'PENDING', paymentSource: 'MANUAL', recovery: { action: 'RECOVER', reference: id, version: '1' } };
  const payment = { paymentId: id, status: 'PENDING', provider: 'SIMULATED', canCheckStatus: true,
    createdAt: base.createdAt, updatedAt: base.createdAt };
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let accesses = 0;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { accesses++; return undefined; } });
  try {
    for (const provider of [false, true]) {
      for (const history of [false, true]) {
        const client = new QueryClient();
        const row = provider ? { ...base, paymentSource: 'PROVIDER', payment, depositReference: 'PROVIDER-1' } : base;
        client.setQueryData(['admin-deposits', 'PENDING', 0], { content: [row], page: 0, size: 20, totalElements: 1 });
        client.setQueryData(['admin-deposit', id], row);
        const grants = ['deposit.records.read', history ? 'deposit.payment-history.read' : 'deposit.payment-history.read.more'];
        const page = workspace('/deposits?depositId=' + id, ['SUPER_ADMIN'], grants, verification, client);
        assert.equal(page.includes('View payment history'), provider && history);
        assert.match(page, /12,345,678,901,234\.1234/);
        assert.match(page, /Fee breakdown unavailable/);
        assert.match(page, /Recovery reference/);
        if (!provider) {
          assert.match(page, /BANK-1/);
          assert.match(page, /proof\.invalid/);
        }
        assert.doesNotMatch(page, /Approve deposit|Reject deposit|Check payment status|Check credit status|Recover deposit|Resume recovery|Retry same request|View user|Create Deposit/);
      }
    }
    assert.equal(accesses, 0);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
});

test('Exchange links and direct pages follow each signed permission, including combined grants', () => {
  const operational = ['exchange.offers.read', 'exchange.capacity.read', 'exchange.batches.read', 'exchange.cases.read'];
  const finance = ['exchange.transactions.read', 'exchange.fees.read'];
  for (const [roles, grants] of [
    [['OPERATIONS_ADMIN'], operational], [['FINANCE_ADMIN'], finance],
    [['OPERATIONS_ADMIN', 'FINANCE_ADMIN'], [...operational, ...finance]], [['SUPER_ADMIN'], [...operational, ...finance]],
    [['SUPER_ADMIN'], []], [['SUPPORT_ADMIN'], ['exchange.transactions.read.all', 'exchange.capacity.read', 'exchange.fees.read']],
  ]) {
    const menu = workspace('/account', roles, grants);
    for (const [path, permission] of Object.entries(exchangeLinks)) {
      assert.equal(menu.includes('href="' + path + '"'), grants.includes(permission));
    }
  }
  for (const [path, permission] of Object.entries(exchangeLinks)) {
    const link = path + '?matchId=private-record&transactionId=private-record&batchId=private-record';
    for (const denied of [workspace(link, ['SUPER_ADMIN'], []), workspace(link, [], [permission], ordinary)]) {
      assert.match(denied, /Page unavailable/);
      assert.doesNotMatch(denied, /private-record/);
    }
    assert.doesNotMatch(workspace(path, [], [permission]), /Page unavailable|Create offer|Find offers|Cancel offer|Resume settlement/);
  }
});

test('read-only offers require a separate capacity grant for summaries and match history', () => {
  for (const extra of [[], ['exchange.capacity.read']]) {
    const client = new QueryClient();
    const offer = { offerId: '00000000-0000-4000-8000-000000000002', userId: 'owner', status: 'OPEN',
      fromCurrency: 'CAD', toCurrency: 'NGN', totalAmount: '10000000000000.0001', rate: '2.0000',
      filledAmount: '0', remainingAmount: '10000000000000.0001', expiresAt: null, createdAt: '2026-12-12T14:00:00Z' };
    client.setQueryData(['offers', 'All', '', { excludeCancelled: false, excludeExpired: false }, 0],
      { content: [offer], page: 0, totalPages: 1, totalElements: 1 });
    const page = workspace('/offers', [], ['exchange.offers.read', ...extra], verification, client);
    assert.match(page, /10000000000000\.0001/);
    assert.equal(page.includes('View match history'), !!extra.length);
    assert.equal(page.includes('Offer capacity'), !!extra.length);
    assert.doesNotMatch(page, /Cancel offer|Create offer|Find offers|Fund recovery/);
  }
});

test('batch links and transaction detail do not imply access to case or fee panels', () => {
  const id = '00000000-0000-4000-8000-000000000003';
  for (const extra of [[], ['exchange.fees.read'], ['exchange.cases.read']]) {
    const client = new QueryClient();
    client.setQueryData(['admin-exchange', id], { batchId: id, status: 'REQUIRES_REVIEW', legs: [
      { transactionId: id, matchId: id, offerId: id, status: 'REQUIRES_REVIEW' },
    ] });
    const detail = workspace('/transactions/exchanges?batchId=' + id, [], ['exchange.batches.read', ...extra], verification, client);
    assert.equal(detail.includes('Participant fees'), extra.includes('exchange.fees.read'));
    assert.equal(detail.includes('Open case for match'), extra.includes('exchange.cases.read'));
    assert.doesNotMatch(detail, /Resume settlement|Retry confirmation|Collect rounding|Release rounding/);
    const transactions = new QueryClient();
    transactions.setQueryData(['admin-transaction-history', id], []);
    const history = workspace('/transactions?transactionId=' + id, [], ['exchange.transactions.read', ...extra], verification, transactions);
    assert.match(history, /No history recorded/);
    assert.equal(history.includes('Participant fees'), extra.includes('exchange.fees.read'));
  }
});

test('Deposit controls follow current permissions and evidence, including combined roles and unknown creators', () => {
  const id = crypto.randomUUID();
  const creator = crypto.randomUUID();
  const actor = '00000000-0000-4000-8000-000000000001';
  const manual = { depositId: id, userId: crypto.randomUUID(), depositReference: 'TEST', createdByAdminId: creator,
    amount: '100.00', currency: 'CAD', status: 'PENDING', createdAt: '2030-01-01T00:00:00Z', paymentSource: 'MANUAL' };
  /** Render the real detail panel with cached authorized evidence and grant combinations. */
  function detail(changes, ...permissions) {
    const client = new QueryClient();
    client.setQueryData(['admin-deposit', id], { ...manual, ...changes });
    return workspace('/deposits?depositId=' + id, ['SUPER_ADMIN', 'FINANCE_ADMIN'],
      ['deposit.records.read', ...permissions], verification, client);
  }
  const grants = ['deposit.records.approve', 'deposit.records.reject', 'deposit.payment.check',
    'deposit.wallet-credit.check', 'deposit.wallet-credit.recover'];
  const page = detail({}, ...grants);
  assert.ok(page.includes(creator));
  assert.match(page, /I verified receipt of 100.00 CAD/);
  assert.match(page, /Rejection reason/);
  assert.doesNotMatch(page, /Check payment status|Check Wallet credit|Recover deposit/);
  const own = detail({ createdByAdminId: actor }, ...grants);
  assert.match(own, /different administrator must approve/);
  assert.match(own, /Rejection reason/);
  assert.doesNotMatch(own, /Approve and credit/);
  assert.doesNotMatch(detail({ createdByAdminId: null }, ...grants), /Approve and credit/);
  assert.doesNotMatch(detail({ status: 'VERIFIED' }, ...grants), /Approve and credit|Rejection reason/);
  assert.doesNotMatch(detail({}, 'deposit.records.reject'), /Approve and credit/);
  const payment = { paymentId: id, provider: 'SIMULATED', canCheckStatus: true, status: 'UNKNOWN',
    walletCreditReference: 'private-key', createdAt: manual.createdAt, updatedAt: manual.createdAt };
  const provider = { paymentSource: 'PROVIDER', payment };
  const check = detail(provider, ...grants);
  assert.match(check, /Check payment status/);
  assert.match(check, /first Wallet credit/);
  assert.doesNotMatch(check, /private-key|Approve and credit|Rejection reason/);
  assert.doesNotMatch(detail({ ...provider, payment: { ...payment, reviewRequired: true } }, ...grants), /Check payment status/);
  const credit = { status: 'CREDIT_PENDING', decidedByAdminId: actor, recovery: { action: 'RECOVER', version: '2', reference: null } };
  const ops = detail(credit, 'deposit.wallet-credit.check');
  assert.match(ops, /Check Wallet credit/);
  assert.match(ops, /cannot send another credit/);
  assert.ok(ops.includes(actor));
  assert.doesNotMatch(ops, /Recover deposit/);
  assert.match(detail(credit, 'deposit.wallet-credit.recover'), /Recover deposit/);
  assert.doesNotMatch(detail({ ...credit, recovery: { action: 'WAIT', reference: id, version: '3' } }, ...grants),
    /Recover deposit|Resume recovery/);
  assert.match(detail({ ...credit, recovery: { action: 'RESUME', reference: id, version: '4' } }, ...grants),
    /Resume recovery/);
});
