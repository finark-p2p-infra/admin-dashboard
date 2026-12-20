import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const { default: Settings } = await loader.ssrLoadModule('/src/features/fees/pages/FeeConfigurationsPage.tsx');
const { default: Create } = await loader.ssrLoadModule('/src/features/fees/pages/CreateFeePage.tsx');
const rule = { id: '00000000-0000-4000-8000-000000000009', type: 'Offer creator', method: 'Flat',
  currency: 'NGN', value: '500.00', status: 'Draft', effectiveFrom: '2030-01-01T00:00:00Z', version: 3 };
const initial = { enabled: true, version: 1, changedAt: '2026-12-20T10:20:30Z', changedBy: null };

/** Render real Fee Settings screens with independent rule, rounding and currency reads. */
async function render({ page = Settings, config = rule, rounding = initial, pending } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false, retry: false } } });
  client.setQueryData(['wallet-currencies'], { currencies: ['CAD', 'NGN'], minorUnits: { CAD: 2, NGN: 2 } });
  const currency = pending?.key === 'p2p-admin.pending-fee-activation' ? pending.item.currency : '';
  client.setQueryData(['fee-configs', config.type, currency, 'All', 0], {
    content: [config], number: 0, size: 20, totalElements: 1, totalPages: 1,
  });
  client.setQueryData(['fee-rounding'], rounding ?? initial);
  if (!rounding) await assert.rejects(client.fetchQuery({ queryKey: ['fee-rounding'], queryFn: async () => { throw new Error('Offline'); } }));
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => pending?.key === key ? JSON.stringify(pending.item) : null,
  } });
  try {
    const initialEntries = [{ pathname: '/fees', state: { createdFeeType: config.type } }];
    return renderToStaticMarkup(createElement(QueryClientProvider, { client },
      createElement(MemoryRouter, { initialEntries }, createElement(page))))
      .replace(/<style[^>]*>.*?<\/style>/gs, '').replace(/ class="[^"]+"/g, '');
  } finally {
    client.clear();
    if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
    else delete globalThis.sessionStorage;
  }
}

test('Fee Settings shows the actual rounding decision and never invents a value on failure', async () => {
  const html = await render();
  assert.equal(html.match(/>Collect rounding charge</g)?.length, 1);
  assert.match(html, /<input\b(?=[^>]*role="switch")(?=[^>]*aria-labelledby="rounding-heading")[^>]*checked=/);
  assert.match(html, /Version 1 .*Initial setting/);
  const off = await render({ rounding: { ...initial, version: 2, enabled: false, changedBy: rule.id } });
  assert.match(off, />Off</);
  assert.match(off, /Version 2 .*Changed by 00000000/);
  assert.doesNotMatch(off, /<input\b[^>]*checked=/);
  const unavailable = await render({ rounding: null });
  assert.match(unavailable, /Rounding setting unavailable/);
  assert.match(unavailable, />Retry</);
  assert.doesNotMatch(unavailable, /role="switch"/);
  assert.match(unavailable, /500\.00 NGN/);
});

test('the selected role and currency are versioned independently and both paid and zero prices can be activated', async () => {
  for (const type of ['Offer creator', 'Matcher', 'Transfer']) {
    const paid = await render({ config: { ...rule, type } });
    assert.ok(paid.includes('View ' + type + ' fee for NGN, Draft, version 3'));
    assert.match(paid, /500\.00 NGN/);
    if (type !== 'Transfer') assert.match(paid, /Receiving currency/);
    assert.doesNotMatch(paid, /only zero fees can be activated/);
    assert.match(paid, /<button\b(?![^>]*disabled)[^>]*>Activate configuration<\/button>/);
    const zero = await render({ config: { ...rule, type, value: '0.000000' } });
    assert.match(zero, /<button\b(?![^>]*disabled)[^>]*>Activate configuration<\/button>/);
  }
  const history = await render({ config: { ...rule, type: 'Transaction', status: 'Inactive' } });
  assert.match(history, /read-only/);
  assert.doesNotMatch(history, /Activate configuration/);
});

test('fee creation uses a receipt currency and unresolved writes remain visible and blocked after reload', async () => {
  const form = await render({ page: Create });
  assert.match(form, /Review and preview/);
  assert.match(form, />Offer creator</);
  assert.match(form, /Receiving currency/);
  assert.match(form, /Enter 0 for free pricing/);
  const interrupted = await render({ page: Create, pending: { key: 'p2p-admin.pending-fee-config.v1', item: rule } });
  assert.match(interrupted, /previous fee creation result is unknown/);
  assert.match(interrupted, /Type: Offer creator .*Rule currency: NGN/);
  assert.match(interrupted, /<fieldset[^>]*disabled/);
  const config = { ...rule, type: 'Deposit' };
  const activation = await render({ config, pending: { key: 'p2p-admin.pending-fee-activation', item: config } });
  assert.match(activation, /Activation needs review/);
  assert.match(activation, />Check current configurations</);
  assert.match(activation, /<button\b[^>]*disabled[^>]*>Activate configuration<\/button>/);
});
