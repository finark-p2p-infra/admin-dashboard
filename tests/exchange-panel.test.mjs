import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const customer = '00000000-0000-4000-8000-000000000001';
const otherCustomer = '00000000-0000-4000-8000-000000000002';
const offer = '00000000-0000-4000-8000-000000000003';
let loader;
let ExchangePanel;

before(async () => {
  loader = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ({ default: ExchangePanel } = await loader.ssrLoadModule('/src/features/exchanges/components/ExchangePanel.tsx'));
});

after(async () => { await loader?.close(); });

/** Render the actual quote control with a saved exchange and return its disabled state. */
function reviewQuoteIsDisabled(status, userId = customer, offerIds = [offer]) {
  const attempt = {
    userId: customer,
    quoteId: '00000000-0000-4000-8000-000000000004',
    key: 'original-confirmation',
    result: status === undefined ? undefined : {
      batchId: '00000000-0000-4000-8000-000000000005',
      status,
      sourceCurrency: 'CAD',
      targetCurrency: 'NGN',
      requestedAmount: '100',
      allocatedAmount: status === 'SETTLED' ? '100' : '0',
      remainingAmount: status === 'SETTLED' ? '0' : '100',
      legs: [],
    },
  };
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => JSON.stringify(attempt) },
  });
  try {
    const html = renderToStaticMarkup(createElement(ExchangePanel, {
      search: { userId, sourceCurrency: 'CAD', targetCurrency: 'NGN', sendAmount: '5' },
      offerIds,
      onLockChange: () => {},
    }));
    const button = html.match(/<button\b[^>]*>Review quote<\/button>/)?.[0];
    assert.ok(button, 'Review quote should be present');
    return /\sdisabled(?:\s|=|>)/.test(button);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  }
}

test('final exchange results allow the same customer to request a fresh quote', () => {
  for (const status of ['SETTLED', 'PARTIALLY_SETTLED', 'UNMATCHED']) {
    assert.equal(reviewQuoteIsDisabled(status), false, status);
  }
  assert.equal(reviewQuoteIsDisabled('SETTLED', customer, []), true);
});

test('an unresolved exchange preserves the original customer’s recovery and allows another customer to quote', () => {
  for (const status of [undefined, 'PENDING', 'REQUIRES_REVIEW', 'UNRECOGNIZED']) {
    assert.equal(reviewQuoteIsDisabled(status), true, status);
    assert.equal(reviewQuoteIsDisabled(status, otherCustomer), false, status);
  }
});
