import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

let server;
let OffersPage;
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ default: OffersPage } = await server.ssrLoadModule('/src/features/offers/pages/OffersPage.tsx'));
});
after(async () => { await server?.close(); });

const offerId = '00000000-0000-4000-8000-000000000011';
const fullyClaimed = {
  offerId, currency: 'CAD', status: 'FULLY_FILLED', claimedAmount: '10.0000', settledAmount: '0.0000',
  pendingAmount: '10.0000', remainingAmount: '0.0000', availableAmount: '0.0000',
};

/** Render the unfiltered operator list and an independent capacity snapshot without calling the backend. */
async function renderOffers(snapshot, failedRefresh = false) {
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false, retry: false } } });
  const offer = {
    offerId, userId: '00000000-0000-4000-8000-000000000022', fromCurrency: 'CAD', toCurrency: 'NGN',
    totalAmount: '10.0000', filledAmount: snapshot.claimedAmount, remainingAmount: snapshot.remainingAmount,
    rate: '1000.00000000', status: snapshot.status, createdAt: '2026-12-12T14:00:00Z', expiresAt: null,
  };
  client.setQueryData(['offers', 'All', '', { excludeCancelled: false, excludeExpired: false }, 0],
    { content: [offer], page: 0, totalPages: 1, totalElements: 1 });
  const queryKey = ['offer-match-history', offerId, 'capacity', offer.status, 'CAD', offer.filledAmount, offer.remainingAmount];
  client.setQueryData(queryKey, snapshot);
  try {
    if (failedRefresh) {
      await assert.rejects(client.fetchQuery({ queryKey, staleTime: 0,
        queryFn: async () => { throw new Error('upstream diagnostic'); } }));
    }
    return renderToStaticMarkup(createElement(QueryClientProvider, { client },
      createElement(MemoryRouter, null, createElement(OffersPage))))
      .replace(/<style[^>]*>.*?<\/style>/gs, '').replace(/ class="[^"]+"/g, '');
  } finally { client.clear(); }
}

test('admin list starts with two independent unchecked exclusions and retains the server total', async () => {
  const html = await renderOffers(fullyClaimed);
  assert.match(html, /aria-label="Offer exclusions"/);
  assert.match(html, />Exclude cancelled</);
  assert.match(html, />Exclude expired</);
  assert.equal(html.match(/<input\b[^>]*type="checkbox"/g)?.length, 2);
  assert.doesNotMatch(html, /<input\b[^>]*checked=/);
  assert.match(html, />1 found</);
});

test('fully claimed capacity with no settlements stays unavailable and directs operators to the offer’s cases', async () => {
  const html = await renderOffers(fullyClaimed);
  assert.match(html, />Fully claimed</);
  assert.match(html, /Claimed<\/dt><dd[^>]*>10\.0000 CAD/);
  assert.match(html, /Settled<\/dt><dd[^>]*>0\.0000 CAD/);
  assert.match(html, /Pending<\/dt><dd[^>]*>10\.0000 CAD/);
  assert.match(html, /Available to match<\/dt><dd[^>]*>0\.0000 CAD/);
  assert.match(html, /Pending claims have no completed match yet/);
  assert.ok(html.includes(`href="/transactions/review?offerId=${offerId}"`));
  assert.doesNotMatch(html, /Fully filled|Cancel offer/);
});

test('a partially claimed offer displays settled, held and restored amounts independently', async () => {
  const html = await renderOffers({ ...fullyClaimed, status: 'PARTIALLY_FILLED', claimedAmount: '6.0000',
    settledAmount: '4.0001', pendingAmount: '1.9999', remainingAmount: '4.0000', availableAmount: '4.0000' });
  assert.match(html, />Partially claimed</);
  assert.match(html, /Settled<\/dt><dd[^>]*>4\.0001 CAD/);
  assert.match(html, /Pending<\/dt><dd[^>]*>1\.9999 CAD/);
  assert.match(html, /Available to match<\/dt><dd[^>]*>4\.0000 CAD/);
});

test('a remainder blocked by either minimum stays visible without offering it for another match', async () => {
  const html = await renderOffers({ ...fullyClaimed, status: 'PARTIALLY_FILLED', claimedAmount: '9.9901',
    settledAmount: '9.9901', pendingAmount: '0.0000', remainingAmount: '0.0099', availableAmount: '0.0000' });
  assert.match(html, /Unclaimed<\/dt><dd[^>]*>0\.0099 CAD/);
  assert.match(html, /Available to match<\/dt><dd[^>]*>0\.0000 CAD/);
  assert.match(html, /cannot meet the minimum in both currencies/);
  assert.match(html, /stays reserved.*Fund recovery/);
});

test('a fully settled offer does not suggest unresolved claims', async () => {
  const html = await renderOffers({ ...fullyClaimed, settledAmount: '10.0000', pendingAmount: '0.0000' });
  assert.match(html, /Settled<\/dt><dd[^>]*>10\.0000 CAD/);
  assert.doesNotMatch(html, /Pending claims have no completed match yet|Check Needs Review/);
});

test('a failed capacity refresh hides stale totals and leaves completed history accessible', async () => {
  const html = await renderOffers(fullyClaimed, true);
  assert.match(html, /Capacity unavailable\. Refresh the offer/);
  assert.ok(html.includes(`href="/transactions/review?offerId=${offerId}"`));
  assert.match(html, />View match history<\/button>/);
  assert.doesNotMatch(html, /Settled<\/dt>|Pending<\/dt>|Available to match<\/dt>|upstream diagnostic/);
});
