import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/** Extract the ordered active codes and scales at build time. Fail closed on inconsistent metadata. */
export function feeCurrencies(catalogue) {
  const currencies = [];
  const minorUnits = {};
  for (const { code, minorUnits: scale, isActive } of catalogue.supportedCurrencies) {
    if (isActive === false) continue;
    if (isActive !== true || typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)
        || Object.hasOwn(minorUnits, code) || !Number.isInteger(scale) || scale < 0 || scale > 4) {
      throw new Error('Invalid active currency in the Fee Commons catalogue.');
    }
    currencies.push(code);
    minorUnits[code] = scale;
  }
  if (!currencies.length) throw new Error('Fee requires at least one active currency.');
  return { currencies, minorUnits };
}

/** Docker extracts the pinned resource before the Node stage. Local builds use the same script. */
export function loadFeeCurrencies() {
  const raw = process.env.FEE_BUILD_CATALOGUE
    ? readFileSync(process.env.FEE_BUILD_CATALOGUE, 'utf8')
    : execFileSync('sh', ['fee-catalogue.sh'], { encoding: 'utf8' });
  return feeCurrencies(JSON.parse(raw));
}
