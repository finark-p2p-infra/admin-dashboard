import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let OperationsCaseDetail;
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ default: OperationsCaseDetail } = await server.ssrLoadModule('/src/features/exchanges/components/OperationsCaseDetail.tsx'));
});
after(async () => { await server?.close(); });

/** Present an observed case without sending requests or invoking any operation. */
function renderCase(action, reason, recovery = null) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const openedAt = '2026-12-10T10:01:02-05:00';
  const correlationId = 'a0000000-0000-4000-8000-000000000001';
  const matchId = 'a0000000-0000-4000-8000-000000000002';
  const leg = { matchId, offerId: 'offer', transactionId: 'transaction', operationPhase: 'TRANSACTION_REQUESTED',
    matchingStatus: 'REQUIRES_REVIEW', sourceAmount: '10000.0000', targetAmount: '10.0000' };
  client.setQueryData(['operations-exchange-case', matchId, 0], {
    correlationId, summary: { ...leg, batchId: 'batch', path: 'MANUAL_BATCH', customerId: 'customer', openedAt,
      dispatchStartedAt: null, sourceCurrency: 'NGN', targetCurrency: 'CAD', recoveryStatus: recovery?.status ?? null },
    evidence: { ...leg, settlementOutcome: action ? 'FENCED' : 'UNKNOWN', fees: [], recovery, eligibleForRecovery: !!action },
    actions: { canRecover: !!action, canInvestigate: false, available: action ? [action] : [], reason },
    audit: { items: [], page: 0, hasNext: false },
  });
  try {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client },
      createElement(OperationsCaseDetail, { matchId, onClose: () => {} })));
  } finally { client.clear(); }
}

test('Needs Review shows one eligible action or a traceable explanation that the case remains held', () => {
  assert.match(renderCase('COMPENSATE', null), />Recover funds<\/button>/);
  const pending = { recoveryId: 'pending', status: 'WALLET_PENDING', updatedAt: '2026-12-10T10:01:02-05:00' };
  const retry = renderCase('COMPENSATE', null, pending);
  assert.match(retry, />Resume recovery<\/button>/);
  assert.doesNotMatch(retry, /Confirmed release/);
  const stopped = renderCase(null, 'STOPPED_BEFORE_DISPATCH');
  assert.match(stopped, /No funds were released/);
  assert.match(stopped, /Reference a0000000-0000-4000-8000-000000000001/);
  assert.doesNotMatch(stopped, /Recover funds|Resume recovery|Confirmed release/);
  const conflict = renderCase(null, 'EVIDENCE_CONFLICT', {
    ...pending, status: 'COMPLETED', currency: 'NGN', releasedAmount: '10000.0000',
  });
  assert.match(conflict, /evidence conflicts/);
  assert.doesNotMatch(conflict, /Recover funds|Confirmed release|Recovery completed/);
});
