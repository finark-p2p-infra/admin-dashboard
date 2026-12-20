import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { loadApi } from './load-api.mjs';

const users = await loadApi('users-wallets/api/usersApi');
const { matchAmountUnits, sameStoredAmount, displayAmount } = await loadApi('shared/utils/matchAmount');
const { validateFeeAmounts, validFeeGross } = await loadApi('fees/feeAmounts');
const { safeMessage } = await loadApi('shared/http/apiErrors');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('Wallet supplies the complete set of active codes and exact integer scales', async () => {
  const data = { currencies: ['AAA', 'CAD', 'BBB'], minorUnits: { AAA: 0, CAD: 2, BBB: 3 } };
  globalThis.fetch = async url => {
    assert.equal(url, '/internal/wallets/currencies');
    return Response.json(data);
  };
  assert.deepEqual(await users.getCurrencyMetadata(), data);
  for (const raw of ['{"currencies":["CAD"]}', '{"currencies":["CAD","CAD"],"minorUnits":{"CAD":2}}',
    '{"currencies":["CAD"],"minorUnits":{"CAD":2,"AAA":0}}', '{"currencies":["CAD"],"minorUnits":{"BBB":3}}',
    ...['2,"CAD":3', '"2"', '5', '-1', '0.5', '2.0000000000000000001', 'null']
      .map(token => '{"currencies":["CAD"],"minorUnits":{"CAD":' + token + '}}')]) {
    globalThis.fetch = async () => new Response(raw);
    await assert.rejects(users.getCurrencyMetadata(), /Reference/);
  }
});

test('new principals reject extra significant digits, overflow, and missing precision without rounding', () => {
  for (const [scale, exact, units, invalid] of [
    [0, '1.0000', 10000n, '1.01'], [2, '0.0100', 100n, '0.015'], [3, '1.234000', 12340n, '1.2345'],
    [2, '999999999999999.990', 9999999999999999900n, '1000000000000000'],
  ]) {
    assert.equal(matchAmountUnits(exact, scale), units);
    assert.equal(matchAmountUnits(invalid, scale), null);
  }
  for (const value of ['0.009', '0', '-0.01', '1e2', '1,000', 1.01]) assert.equal(matchAmountUnits(value, 3), null);
  assert.equal(matchAmountUnits('10', undefined), null);
});

test('balances and confirmations retain historical fractions and never round away a residual', () => {
  assert.deepEqual(users.mapWallets({ wallets: [
    {currency:'CAD', availableBalance:'999999999999999.1200', reservedBalance:'0.0001'},
    {currency:'OLD', availableBalance:'3.0090', reservedBalance:'0.0000'},
  ] }, {CAD: 2}), [
    {currency:'CAD', available:'999999999999999.12', reserved:'0.0001'},
    {currency:'OLD', available:'3.0090', reserved:'0.0000'},
  ]);
  assert.equal(displayAmount('19.0000', 0), '19');
  assert.equal(displayAmount('19.1', 3), '19.100');
  assert.equal(displayAmount('18.5900', 2), '18.59');
  assert.equal(displayAmount('0.0550', 2), '0.055');
  assert.equal(sameStoredAmount('0.0550', '0.055'), true);
  assert.equal(sameStoredAmount('0.0550', '0.06'), false);
  assert.equal(sameStoredAmount('999999999999999.9998', '999999999999999.9999'), false);
});

test('receipt and source fees use only their selected currency, with six-place rates and exact bounds', () => {
  const terms = { type:'Offer creator', method:'Percentage', currency:'CAD', value:'120.123456', minFee:'0.0100' };
  const units = { AAA: 0, CAD: 2, BBB: 3 };
  for (const type of ['Offer creator', 'Matcher', 'Transfer', 'Deposit', 'Withdrawal']) {
    const rule = { ...terms, type };
    assert.deepEqual(validateFeeAmounts(rule, units), {});
    assert.match(validateFeeAmounts({...rule, method:'Flat'}, units).value, /2 decimal places for CAD/);
    assert.match(validateFeeAmounts({...rule, currency:'AAA'}, units).minFee, /0 decimal places for AAA/);
    assert.match(validateFeeAmounts({...rule, maxFee:'0.019'}, units).maxFee, /2 decimal places/);
    assert.deepEqual(validateFeeAmounts({...rule, value:'9999999999999.999999'}, units), {});
    assert.deepEqual(validateFeeAmounts({...rule, method:'Flat', value:'0.019', currency:'BBB'}, units), {});
    for (const value of ['1.0000001', '10000000000000', '-1', '1e3']) {
      assert.match(validateFeeAmounts({...rule, value}, units).value, /six decimal/);
    }
    assert.match(validateFeeAmounts({...rule, minFee:'9999999999999.99', maxFee:'9999999999999.98'}, units).maxFee, /minimum/);
    assert.match(validateFeeAmounts({...rule, value:'0.000000'}, units).minFee, /positive minimum/);
    assert.deepEqual(validateFeeAmounts({...rule, value:'0', minFee:'0'}, units), {});
  }
  assert.match(validateFeeAmounts(terms, {}).currency, /active/);
});

test('draft previews require the currency precision, 13 whole digits and a positive gross amount', () => {
  assert.equal(validFeeGross('0.01', 2), true);
  assert.equal(validFeeGross('9999999999999.99', 2), true);
  assert.equal(validFeeGross('10000000000000', 2), false);
  assert.equal(validFeeGross('0.001', 3), false);
  assert.equal(validFeeGross('0.019', 2), false);
  assert.equal(validFeeGross('1', undefined), false);
});

test('only documented precision errors reach the dashboard', () => {
  const message = 'Use up to 15 whole and 2 decimal places for CAD.';
  assert.equal(safeMessage({validationErrors: {sendAmount:message}}, 400, ''), 'sendAmount — ' + message);
  for (const detail of ['amount allows at most 15 whole digits and 2 fractional digits for CAD',
    'amount must be at least 0.01 with at most 13 whole digits and 2 fractional digits for NGN',
    'Minimum fee must fit 13 whole digits and 2 decimal places for CAD']) {
    assert.equal(safeMessage({detail}, 400, ''), detail);
    assert.equal(safeMessage({detail:detail + ' private'}, 400, ''), 'Check the request details.');
    assert.equal(safeMessage({detail}, 500, 'Unavailable'), 'Unavailable');
  }
});
