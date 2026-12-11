import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const offer = {
  offerId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  fromCurrency: 'CAD',
};
const recoveryId = '00000000-0000-4000-8000-000000000003';
const fundsKey = ['offer-recovery', offer.offerId, 'funds'];
let loader;
let OfferRecoveryPanel;

before(async () => {
  loader = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ({ default: OfferRecoveryPanel } = await loader.ssrLoadModule('/src/features/offers/components/OfferRecoveryPanel.tsx'));
});

after(async () => { await loader?.close(); });

/** Render the panel from an inactive-offer read and an optional saved recovery receipt. */
function renderRecoveryPanel(funds, recovery) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(fundsKey, {
    offerId: offer.offerId, userId: offer.userId, currency: 'CAD', offerStatus: 'CANCELLED',
    remainingUnmatchedAmount: '34.0000', recoverableAmount: '0.0000', confirmedRecoveredAmount: '0.0000',
    unavailableClaimedAmount: '15.0000', pendingRecoveryId: null, requiresReview: true, ...funds,
  });
  if (recovery) client.setQueryData(['offer-recovery', offer.offerId, 'operation', recoveryId], {
    offerId: offer.offerId, recoveryId, currency: 'CAD', amount: '34.0000', ...recovery,
  });

  const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: { getItem: () => recovery ? JSON.stringify({ kind: 'operation', recoveryId }) : null },
  });
  try {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(OfferRecoveryPanel, { offer })));
  } finally {
    client.clear();
    if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
    else delete globalThis.sessionStorage;
  }
}

test('a cancelled offer can be checked on recovery when authorized by Offer', () => {
  const available = renderRecoveryPanel({ canAttemptRecovery: true });
  assert.match(available, />Recover funds<\/button>/);
  assert.doesNotMatch(available, /Eligible to recover/);

  const held = renderRecoveryPanel({ canAttemptRecovery: false });
  assert.doesNotMatch(held, />Recover funds<\/button>/);
  assert.match(held, /Offer requires review/);

  const pending = renderRecoveryPanel({ canAttemptRecovery: true, pendingRecoveryId: recoveryId }, {
    status: 'PENDING', correlationId: 'pending-wallet-attempt',
  });
  assert.doesNotMatch(pending, />Recover funds<\/button>/);
  assert.match(pending, />Resume recovery<\/button>/);
  assert.match(pending, /Reference pending-wallet-attempt/);
});

test('the panel shows the persisted failure reference and reports release only after confirmation', () => {
  const failed = renderRecoveryPanel({ canAttemptRecovery: true }, {
    status: 'FAILED', failureReference: 'original-wallet-rejection', correlationId: 'later-status-read',
  });
  assert.match(failed, /role="alert"[^>]*>[\s\S]*Unable to recover funds\./);
  assert.match(failed, /Reference original-wallet-rejection/);
  assert.doesNotMatch(failed, /later-status-read|was released/);

  const confirmed = renderRecoveryPanel({ canAttemptRecovery: false }, { status: 'CONFIRMED' });
  assert.match(confirmed, /role="status"[^>]*>[\s\S]*34\.0000 CAD was released/);
});
