import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const { getRevenue } = await loadApi('fees/api/revenueApi');
const { previewFunding, listFeeConfigs, createFeeConfig } = await loadApi('fees/api/feesApi');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const zero = { collected: '0.0000', reversed: '0.0000', net: '0.0000' };
const refunded = { category: 'WITHDRAWAL_FEE', collected: '1.0000', reversed: '1.0000', net: '0.0000' };
const cad = { currency: 'CAD', collected: '1.0000', reversed: '1.0000', net: '0.0000',
  categories: [refunded, ...['FEE', 'ROUNDING_CHARGE', 'DEPOSIT_FEE'].map(category => ({ category, ...zero }))] };
const ngn = { currency: 'NGN', collected: '105620', reversed: '1020', net: '104600', categories: [
  { category: 'FEE', ...zero }, { category: 'DEPOSIT_FEE', collected: '60000', reversed: '0', net: '60000' },
  { category: 'WITHDRAWAL_FEE', collected: '40000', reversed: '1000', net: '39000' },
  { category: 'ROUNDING_CHARGE', collected: '5620', reversed: '20', net: '5600' },
] };

test('the Wallet report preserves independent currency totals and sends both filters without an identity', async () => {
  globalThis.fetch = async (path, init) => {
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(Object.keys(init.headers), ['X-Correlation-ID']);
    assert.equal(path, '/api/v1/admin/wallets/revenue');
    return Response.json({ currencies: [cad, ngn] });
  };
  assert.deepEqual(await getRevenue({}), [cad, ngn]);
  globalThis.fetch = async path => {
    assert.equal(path, '/api/v1/admin/wallets/revenue?currency=CAD&category=WITHDRAWAL_FEE');
    return Response.json({ currencies: [{ ...cad, categories: [refunded] }] });
  };
  const [result] = await getRevenue({ currency: 'CAD', category: 'WITHDRAWAL_FEE' });
  assert.deepEqual(result.categories, [refunded]);
  assert.equal(result.net, '0.0000');
});

test('a missing, ambiguous or unauthorized report never substitutes zero or reuses another filter', async () => {
  for (const currencies of [[], [null], [cad, cad], [ngn], [{ ...cad, net: null }], [{ ...cad, net: 1 }],
    [{ ...cad, net: 1, collected: 2 }],
    [{ ...cad, categories: [refunded] }], [{ ...cad, categories: [...cad.categories, refunded] }]]) {
    globalThis.fetch = async () => Response.json({ currencies });
    await assert.rejects(getRevenue({ currency: 'CAD' }), /incomplete.*Reference/);
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ currencies: [cad] }).replace('"net":', '"net":12,"net":'));
  await assert.rejects(getRevenue({}), /unreadable.*Reference/);
  for (const status of [202, 403, 503]) {
    globalThis.fetch = async () => Response.json({ currencies: [cad] }, { status });
    await assert.rejects(getRevenue({}), /Reference/);
  }
});

test('Wallet revenue retains the original four-place JSON decimal beyond binary precision', async () => {
  const category = 'FEE';
  const report = { currency: 'CAD', ...zero, categories: [{ category, ...zero }] };
  globalThis.fetch = async () => new Response(JSON.stringify({ currencies: [report] })
    .replaceAll(/"(collected|net)":"0.0000"/g, '"$1":9007199254740.1234'));
  const [result] = await getRevenue({ category });
  assert.equal(result.net, '9007199254740.1234');
  assert.equal(result.categories[0].collected, result.collected);
});

test('deposit drafts use source currency, retaining explicit zero and enabling expanded lists', async () => {
  const config = { id: '00000000-0000-4000-8000-000000000007', feeType: 'DEPOSIT_FEE', calculationMethod: 'FLAT', currency: 'CAD', value: '0',
    deductionSide: 'SOURCE', status: 'DRAFT', version: 1, effectiveFrom: '2030-01-01T00:00:00Z' };
  globalThis.fetch = async (path, init) => {
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      assert.equal(body.feeType, 'DEPOSIT_FEE');
      assert.equal(body.deductionSource, null);
      assert.equal(body.deductionSide, 'SOURCE');
      return Response.json(config, { status: 201 });
    }
    assert.match(path, /includeDeposits=true/);
    return Response.json({ content: [config], page: { number: 0, size: 20, totalElements: 1, totalPages: 1 } });
  };
  const [rule] = (await listFeeConfigs({})).content;
  assert.equal(rule.type, 'Deposit');
  assert.equal((await createFeeConfig(rule, 2)).value, '0');
});

test('preview selects the exact effective version and refuses legacy additive or missing terms', async () => {
  for (const type of ['Deposit', 'Withdrawal', 'Transfer']) {
    const config = { id: 'fee', type, currency: 'CAD', status: 'Active', version: 2 };
    const context = type === 'Transfer' ? 'SEND' : type.toUpperCase(), feeType = type.toUpperCase() + '_FEE';
    const receipt = { feeConfigId: 'fee', feeConfigVersion: 2, deductionSide: 'SOURCE', feeType, feeCurrency: 'CAD',
      grossAmount: 100, feeAmount: 1, netAmount: 99, totalDebitAmount: 100 };
    globalThis.fetch = async (path, init) => {
      assert.equal(path, '/api/v1/fees/preview');
      assert.deepEqual(JSON.parse(init.body), { context, feeType, sourceCurrency: 'CAD', amount: '100.00' });
      return Response.json(receipt);
    };
    const result = await previewFunding(config, '100.00');
    assert.equal(result.feeAmount, '1');
    assert.equal(result.netAmount, '99');
    for (const change of [{ feeAmount: null }, { netAmount: 100, totalDebitAmount: 101 },
      { feeConfigVersion: 3 }, { feeCurrency: 'NGN' }, { netAmount: '99.0001' }]) {
      globalThis.fetch = async () => Response.json({ ...receipt, ...change });
      await assert.rejects(previewFunding(config, '100.00'), /unavailable.*Reference/);
    }
  }
});

test('an obsolete report is cancelled without following redirection or returning prior data', async () => {
  const controller = new AbortController();
  globalThis.fetch = async (_, init) => {
    assert.equal(init.signal, controller.signal);
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'same-origin');
    controller.abort();
    init.signal.throwIfAborted();
  };
  await assert.rejects(getRevenue({ currency: 'CAD' }, controller.signal));
  assert.ok(controller.signal.aborted);
});
