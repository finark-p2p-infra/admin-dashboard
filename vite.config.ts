import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { loadFeeCurrencies } from './feeCatalogue.mjs';
import { isAllowedLoopbackRequest, isAllowedLocalWriteOrigin } from './localProxyOrigin';
import proxyDefaults from './proxy-defaults.json';

const uuidSegment = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const uuidPattern = new RegExp(`^${uuidSegment}$`);
const depositRecoveryRoute = '^/api/v1/admin/deposits/' + uuidSegment + '/wallet-credit/recover$';
const depositRecoveryPath = new RegExp(depositRecoveryRoute);
const depositPaymentRoute = `^/api/v1/admin/deposits/${uuidSegment}/payment/(?:history|check)$`;
const depositPaymentPath = new RegExp(depositPaymentRoute);
const transferPayoutRoute = `^/api/v1/admin/transfers/${uuidSegment}/payout/(?:history|check)$`;
const transferPayoutPath = new RegExp(transferPayoutRoute);
const caseRoute = `^/internal/matching/operations/exchange-cases(?:/${uuidSegment})?`;
const caseReadPath = new RegExp(caseRoute + '$');
// Only Matching's seven explicit, bodyless operator commands are available through this bridge.
const caseCommands = 'review-interrupted-dispatch|reservation-recovery|claim-recovery|release-recovery|stop-before-dispatch|reconcile-settlement';
const caseCommandRoute = `^/internal/matching/(?:operations/exchange-cases/${uuidSegment}/(?:${caseCommands})`
  + `|recovery/batches/${uuidSegment}/legs/${uuidSegment}/recovery)$`;
const caseCommandPath = new RegExp(caseCommandRoute);
const roundingRoute = `^/internal/matching/operations/exchanges/${uuidSegment}/rounding/(?:COLLECT|RELEASE)$`;
const roundingPath = new RegExp(roundingRoute);
const withdrawalRoute = '^/api/v1/transfers(?:/fee-preview)?$';
const withdrawalPath = new RegExp(withdrawalRoute);
const offerMatchHistoryRoute = `^/internal/admin/exchanges/offers/${uuidSegment}/(?:matches|capacity)`;
const offerMatchHistoryPath = new RegExp(offerMatchHistoryRoute + '$');
const offerRecoveryRoute = `^/api/v1/offers/${uuidSegment}/(?:inactive-funds|recoveries(?:/${uuidSegment}(?:/resume)?)?)`;
const offerRecoveryPath = new RegExp(offerRecoveryRoute + '$');
const { crypto, console } = globalThis as unknown as {
  crypto: { randomUUID(): string };
  console: { warn(...details: unknown[]): void };
};

/** Return the loopback HTTP origin permitted for a protected local proxy route. */
function loopbackTarget(value: string): string | null {
  const origin = /^(http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?)\/?$/i.exec(value);
  if (!origin || (origin[2] && (Number(origin[2]) < 1 || Number(origin[2]) > 65_535))) return null;
  return origin[1];
}

/** Detect request framing that is incompatible with a bodyless API route. */
function hasBodyFraming(headers: Record<string, string | undefined>): boolean {
  const { 'transfer-encoding': transferEncoding, 'content-length': contentLength } = headers;
  return transferEncoding !== undefined || (contentLength !== undefined && contentLength !== '0');
}

type LocalTargets = Record<'matching' | 'deposit' | 'transfer' | 'offer' | 'wallet' | 'fee', string | null>;

/**
 * Attach the test operator only to allowed requests. Offer and Fee use the same operator header.
 * Payment and payout history and enquiries accept no payloads. History is read-only.
 * Existing Transfer list, detail and refund requests retain their original identity header.
 * @param adminId validated server-side operator UUID, absent when configuration is missing or invalid
 * @param local loopback origins, with null for any destination that cannot receive the operator identity
 * @param dashboardPort browser origin port for the selected local stack, absent for preview
 */
function restrictApiRoutes(middlewares: Connect.Server, adminId: string | undefined, local: LocalTargets, dashboardPort?: number) {
  middlewares.use((req, res, next) => {
    // The project does not otherwise need Node's ambient type package.
    const request = req as unknown as {
      url?: string; method?: string; headers: Record<string, string | undefined>; socket?: { remoteAddress?: string };
    };
    const path = (request.url || '').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/internal/')) return next();
    // Route-specific guards need the original Origin even after the header allowlist strips it.
    const { host, origin, referer, 'sec-fetch-site': site } = request.headers;
    // Only the proxy may supply an operator or role. Keep the selected customer on customer routes.
    for (const key of ['x-admin-id', 'x-admin-user-id', 'x-admin-user', 'x-user-role', 'x-service-name', 'x-rehearsal-actor']) {
      delete request.headers[key];
    }
    if (path.startsWith('/api/v1/admin/') || path.startsWith('/internal/admin/')) delete request.headers['x-user-id'];
    if (dashboardPort) {
      if (host !== '127.0.0.1:' + dashboardPort || !isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (referer !== undefined && !referer.startsWith('http://' + host + '/'))
          || (request.method !== 'GET' && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end('Use the same local dashboard origin.');
        return;
      }
      // Never forward browser credentials, simulated authority, method overrides or service identity.
      const allowed = ['host', 'accept', 'content-type', 'content-length', 'transfer-encoding',
        'x-user-id', 'x-correlation-id', 'idempotency-key'];
      for (const key of Object.keys(request.headers)) if (!allowed.includes(key)) delete request.headers[key];
      if (withdrawalPath.test(path) && request.url === path && request.method === 'POST') {
        if (!uuidPattern.test(request.headers['x-user-id'] ?? '')
          || (path === '/api/v1/transfers' && !uuidPattern.test(request.headers['idempotency-key'] ?? ''))
          || request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          res.statusCode = 400;
          res.end('A valid test customer and JSON instruction are required.');
          return;
        }
        return next();
      }
    }
    const report = path === '/api/v1/admin/wallets/revenue' && request.method === 'GET';
    const participant = path === '/api/v1/fees/settlements/participant-preview';
    const preview = (participant || path === '/api/v1/fees/preview') && request.method === 'POST' && request.url === path;
    if (report || preview) {
      const supplied = request.headers['x-correlation-id'];
      const correlationId = supplied && uuidPattern.test(supplied) ? supplied : crypto.randomUUID();
      res.setHeader('X-Correlation-ID', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) console.warn('Fee reporting request failed', { path, correlationId, status: res.statusCode });
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (preview && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end('Local same-origin request required.');
        return;
      }
      if (report ? (!local.wallet || !adminId) : !local.fee) {
        res.statusCode = 503;
        res.end('Local fee reporting is unavailable.');
        return;
      }
      if ((report && hasBodyFraming(request.headers))
          || (preview && request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')) {
        res.statusCode = report ? 400 : 415;
        res.setHeader('Connection', 'close');
        res.end('Unexpected request body.');
        return;
      }
      // The participant preview needs only the selected customer's placeholder. Strip all other identities.
      const customer = request.headers['x-user-id'];
      if (participant && !uuidPattern.test(customer ?? '')) {
        res.statusCode = 400;
        res.end('Choose a customer for the participant preview.');
        return;
      }
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host' && !(preview && ['content-length', 'transfer-encoding'].includes(header))) delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-correlation-id'] = correlationId;
      if (participant) request.headers['x-user-id'] = customer;
      if (report) request.headers['x-admin-user-id'] = adminId;
      else request.headers['content-type'] = 'application/json';
      return next();
    }
    if (offerMatchHistoryPath.test(path) && request.method === 'GET') {
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)) {
        res.statusCode = 403;
        res.end('Offer match history requires a same-origin loopback request.');
        return;
      }
      if (hasBodyFraming(request.headers)) {
        res.statusCode = 400;
        res.setHeader('Connection', 'close');
        res.end('Offer match history requires an empty request body.');
        return;
      }
      if (!local.matching) {
        res.statusCode = 503;
        res.end('Offer match history requires a loopback Matching origin.');
        return;
      }
      // Matching's internal admin route trusts the network boundary. Forward no caller identities or credentials.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host') delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      return next();
    }
    const caseCommand = (caseCommandPath.test(path) || (dashboardPort && roundingPath.test(path)))
      && request.url === path && request.method === 'POST';
    if ((caseReadPath.test(path) && request.method === 'GET') || caseCommand) {
      const suppliedReference = request.headers['x-correlation-id'];
      const correlationId = typeof suppliedReference === 'string' && uuidPattern.test(suppliedReference)
        ? suppliedReference : crypto.randomUUID();
      res.setHeader('X-Correlation-Id', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) console.warn('Matching case request failed', { correlationId, path, status: res.statusCode });
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (caseCommand && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end(caseCommand ? 'A case action requires a same-origin loopback write.'
          : 'Operations case review requires a same-origin loopback request.');
        return;
      }
      if (hasBodyFraming(request.headers)) {
        res.statusCode = 400;
        res.setHeader('Connection', 'close');
        res.end('Operations case requests require an empty body.');
        return;
      }
      if (!local.matching || !adminId) {
        res.statusCode = 503;
        res.end('Set a valid ADMIN_USER_ID and a loopback MATCHING_API_URL for local case review.');
        return;
      }
      // Matching determines which operations the configured admin may perform.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host') delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-admin-user-id'] = adminId;
      request.headers['x-correlation-id'] = correlationId;
      return next();
    }
    const startOfferRecovery = path.endsWith('/recoveries');
    const writeOfferRecovery = startOfferRecovery || path.endsWith('/resume');
    if (offerRecoveryPath.test(path) && request.method === (writeOfferRecovery ? 'POST' : 'GET')) {
      const { 'idempotency-key': recoveryKey, 'x-correlation-id': suppliedReference } = request.headers;
      const correlationId = typeof suppliedReference === 'string' && uuidPattern.test(suppliedReference)
        ? suppliedReference : crypto.randomUUID();
      res.setHeader('X-Correlation-Id', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) {
          console.warn('Offer recovery request failed', { correlationId, method: request.method, path, status: res.statusCode });
        }
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (writeOfferRecovery && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end('Offer recovery requires a same-origin loopback request.');
        return;
      }
      if (hasBodyFraming(request.headers)) {
        res.statusCode = 400;
        res.setHeader('Connection', 'close');
        res.end('Offer recovery requires an empty request body.');
        return;
      }
      if (!local.offer || !adminId) {
        res.statusCode = 503;
        res.end('Set a valid ADMIN_USER_ID and a loopback OFFER_API_URL for local Offer recovery.');
        return;
      }
      // Derive the local operator identity on the proxy, independently of browser headers.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host') delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-admin-user-id'] = adminId;
      request.headers['x-correlation-id'] = correlationId;
      if (startOfferRecovery && typeof recoveryKey === 'string') request.headers['idempotency-key'] = recoveryKey;
      return next();
    }
    // Deposit can initiate a first credit. Transfer only checks the original payout. Both histories are inert.
    const payout = transferPayoutPath.test(path);
    const evidenceRequest = (depositPaymentPath.test(path) || payout)
      && request.method === (path.endsWith('/history') ? 'GET' : 'POST');
    if ((evidenceRequest || (depositRecoveryPath.test(path) && request.method === 'POST')) && request.url === path) {
      const service = payout ? 'Transfer' : 'Deposit';
      const supplied = request.headers['x-correlation-id'];
      const correlationId = supplied && uuidPattern.test(supplied) ? supplied : crypto.randomUUID();
      res.setHeader('X-Correlation-ID', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) console.warn(service + ' operation failed', { correlationId, status: res.statusCode,
          operation: !evidenceRequest ? 'recovery' : request.method === 'GET' ? 'history' : payout ? 'payout-check' : 'payment-check' });
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (request.method === 'POST' && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end('Local same-origin request required.');
        return;
      }
      if (!(payout ? local.transfer : local.deposit) || !adminId) {
        res.statusCode = 503;
        res.end(service + ' operation is unavailable.');
        return;
      }
      if (evidenceRequest) {
        if (hasBodyFraming(request.headers)) {
          res.statusCode = 400;
          res.setHeader('Connection', 'close');
          res.end('Payment enquiries require an empty body.');
          return;
        }
        for (const header of Object.keys(request.headers)) {
          if (header !== 'host') delete request.headers[header];
        }
        request.headers['x-correlation-id'] = correlationId;
        request.headers['x-admin-user-id'] = adminId;
        if (!payout) request.headers['x-user-role'] = 'ADMIN';
        return next();
      }
      if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        res.statusCode = 415;
        res.end('JSON required.');
        return;
      }
      for (const header of Object.keys(request.headers)) {
        if (!['host', 'content-length', 'transfer-encoding'].includes(header)) delete request.headers[header];
      }
      request.headers['content-type'] = 'application/json';
      request.headers['x-correlation-id'] = correlationId;
      request.headers['x-user-id'] = adminId;
      request.headers['x-user-role'] = 'ADMIN';
      return next();
    }
    // Only tagged routes in this allowlist receive a local admin UUID.
    const routes: Array<[RegExp, string, adminService?: 'fee' | 'offer' | 'deposit' | 'transfer']> = [
      [/^\/api\/v1\/users$/, 'POST'],
      [/^\/api\/v1\/users\/me$/, 'PATCH'],
      [/^\/api\/v1\/deposits$/, 'POST'],
      [/^\/api\/v1\/admin\/users(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/internal\/wallets\/currencies$/, 'GET'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}$/, 'POST'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}\/availability$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'POST', 'fee'],
      [/^\/api\/v1\/admin\/fees\/configs\/preview$/, 'POST', 'fee'],
      [new RegExp('^/api/v1/admin/fees/configs/' + uuidSegment + '/activate$'), 'PATCH', 'fee'],
      [/^\/api\/v1\/admin\/fees\/rounding$/, 'GET', 'fee'],
      [/^\/api\/v1\/admin\/fees\/rounding$/, 'PATCH', 'fee'],
      [/^\/api\/v2\/offers$/, 'POST'],
      [/^\/api\/v1\/offers\/marketplace\/cursor$/, 'GET'],
      [/^\/api\/v1\/admin\/offers$/, 'GET', 'offer'],
      [new RegExp('^/api/v1/admin/offers/' + uuidSegment + '/cancel$'), 'POST', 'offer'],
      [/^\/api\/v1\/admin\/deposits(?:\/[0-9a-fA-F-]{36})?$/, 'GET', 'deposit'],
      [/^\/api\/v1\/admin\/deposits\/[0-9a-fA-F-]{36}\/(?:approve|reject|wallet-credit\/retry)$/, 'POST', 'deposit'],
      [/^\/api\/v1\/admin\/transfers(?:\/[0-9a-fA-F-]{36})?$/, 'GET', 'transfer'],
      [/^\/api\/v1\/admin\/transfers\/[0-9a-fA-F-]{36}\/refund$/, 'POST', 'transfer'],
      [/^\/api\/v1\/exchanges\/quote$/, 'POST'],
      [/^\/api\/v1\/exchanges$/, 'POST'],
      [/^\/api\/v1\/exchanges\/[0-9a-fA-F-]{36}$/, 'GET'],
      [/^\/internal\/admin\/transactions$/, 'GET'],
      [/^\/internal\/admin\/transactions\/[0-9a-fA-F-]{36}\/history$/, 'GET'],
      [/^\/internal\/admin\/transactions\/[0-9a-fA-F-]{36}\/participant-fees$/, 'GET'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}\/ledger$/, 'GET'],
      [/^\/internal\/admin\/exchanges$/, 'GET'],
      [/^\/internal\/admin\/exchanges\/[0-9a-fA-F-]{36}$/, 'GET'],
    ];
    const route = routes.find(([pattern, method]) => pattern.test(path) && request.method === method);
    if (route) {
      const [, , adminService] = route;
      if (adminService === 'offer' || adminService === 'fee') {
        // Apply the same origin and framing checks to Vite preview, which has no fixed dashboard port.
        const read = request.method === 'GET';
        if ((!read || adminService === 'fee') && request.url !== path) {
          res.statusCode = 404; res.end('API route not available'); return;
        }
        if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
            || (!read && !isAllowedLocalWriteOrigin(origin, host))) {
          res.statusCode = 403; res.end('Local same-origin request required.'); return;
        }
        const bodyless = read || path.endsWith('/activate');
        if (bodyless && hasBodyFraming(request.headers)) {
          res.statusCode = 400; res.end('An empty request body is required.'); return;
        }
        if (!bodyless && request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          res.statusCode = 415; res.end('JSON is required.'); return;
        }
        const allowed = ['host', 'accept', 'x-correlation-id', 'content-length'];
        if (!bodyless) allowed.push('content-type', 'transfer-encoding');
        if (!read && adminService === 'offer') allowed.push('idempotency-key');
        for (const key of Object.keys(request.headers)) if (!allowed.includes(key)) delete request.headers[key];
      }
      // Require same-origin browser requests for the existing deposit and transfer actions.
      if (request.method === 'POST' && (path === '/api/v1/deposits' || adminService === 'deposit' || adminService === 'transfer')
          && !isAllowedLocalWriteOrigin(origin, host)) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ code: 'INVALID_ORIGIN', message: 'This action requires a same-origin local request.' }));
        return;
      }
      if (request.method === 'PATCH' && path === '/api/v1/users/me' && !isAllowedLocalWriteOrigin(origin, host)) {
        res.statusCode = 403; res.end('Same-origin request required'); return;
      }
      if (request.method === 'PATCH' && path === '/api/v1/users/me' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.headers['x-user-id'] || '')) {
        res.statusCode = 400; res.end('Select a valid user'); return;
      }
      if (path === '/api/v1/deposits') {
        if (!request.headers['x-user-id'] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.headers['x-user-id'])) {
          res.statusCode = 400; res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'USER_IDENTITY_NOT_CONFIGURED', message: 'Select a valid user.' })); return;
        }
      }
      if (adminService) {
        if (!adminId || !local[adminService]) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'ADMIN_IDENTITY_NOT_CONFIGURED',
            message: 'Set a valid ADMIN_USER_ID and loopback service URL, then restart the dashboard.' }));
          return;
        }
        if (adminService === 'deposit') {
          request.headers['x-user-id'] = adminId;
          request.headers['x-user-role'] = 'ADMIN';
        } else if (adminService === 'fee' || adminService === 'offer') {
          request.headers['x-admin-user-id'] = adminId;
        } else {
          request.headers['x-admin-id'] = adminId;
        }
      }
      if (path === '/api/v2/offers' || path === '/api/v1/offers/marketplace/cursor' || path.startsWith('/api/v1/exchanges')) {
        // Creation and discovery act on the selected user, not the administrative placeholder.
        if (!request.headers['x-user-id'] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.headers['x-user-id'])) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'USER_IDENTITY_NOT_CONFIGURED', message: 'Select a valid user before making this request.' }));
          return;
        }
      }
      return next();
    }
    res.statusCode = 404;
    res.end('API route not available');
  });
}

/**
 * Resolve one configured service. Reject remote destinations or a mixed stack before
 * the development server can send customer data or the operator to another environment.
 * @param key server-only variable for the service
 * @param value override from Vite or the performance launcher
 * @param mode standard dashboard mode, absent during a build or local preview
 */
function serviceOrigin(key: keyof typeof proxyDefaults, value: string | undefined, mode?: string): string {
  const fallback = proxyDefaults[key];
  const target = value || fallback;
  if (mode !== 'development' && mode !== 'performance') return target;
  const origin = loopbackTarget(target);
  if (!origin) throw new Error(key + ' requires a loopback HTTP origin.');
  // The performance runner supplies each exact 19080–19087 origin, overriding .env.local.
  if (mode === 'performance' && origin !== fallback.replace(':808', ':1908')) {
    throw new Error('Start the performance dashboard with npm run dev:performance. Check ' + key + '.');
  }
  const port = Number(origin.split(':').at(-1));
  if (mode === 'development' && ((port >= 19080 && port <= 19087) || [5173, 5174, 19180, 19280].includes(port))) {
    throw new Error(key + ' must point to the corresponding development service.');
  }
  return origin;
}

/**
 * Keep the development proxy and full-amount UI on the same stack. The only
 * configuration exposed to the client is the environment label.
 */
export default defineConfig(({ mode, command, isPreview }) => {
  // Session builds must never give the Vite proxy a chance to inject a local actor or bypass Gateway.
  if (mode === 'fee-history-verification') {
    return {
      plugins: [react()],
      define: { __FEE_CURRENCIES__: JSON.stringify(loadFeeCurrencies()) },
      server: { host: '127.0.0.1' }, preview: { host: '127.0.0.1' },
    };
  }
  const serving = command === 'serve' && !isPreview;
  // An obsolete performance launch must never fall back to development services.
  if (serving && mode.startsWith('fma-')) throw new Error('Use npm run dev or npm run dev:performance.');
  const dashboardPort = serving && mode === 'development' ? 5173 : serving && mode === 'performance' ? 5174 : undefined;
  const label = mode === 'performance' ? 'Full amount · Performance' : 'Full amount · Local';
  const env = loadEnv(mode, '.', [...Object.keys(proxyDefaults), 'ADMIN_USER_ID']);
  const adminId = uuidPattern.test(env.ADMIN_USER_ID ?? '') ? env.ADMIN_USER_ID : undefined;
  const serviceMode = serving ? mode : undefined;
  const user = serviceOrigin('USER_API_URL', env.USER_API_URL, serviceMode);
  const wallet = serviceOrigin('WALLET_API_URL', env.WALLET_API_URL, serviceMode);
  const fee = serviceOrigin('FEE_API_URL', env.FEE_API_URL, serviceMode);
  const offer = serviceOrigin('OFFER_API_URL', env.OFFER_API_URL, serviceMode);
  const matching = serviceOrigin('MATCHING_API_URL', env.MATCHING_API_URL, serviceMode);
  const settlement = serviceOrigin('SETTLEMENT_API_URL', env.SETTLEMENT_API_URL, serviceMode);
  const deposit = serviceOrigin('DEPOSIT_API_URL', env.DEPOSIT_API_URL, serviceMode);
  const transfer = serviceOrigin('TRANSFER_API_URL', env.TRANSFER_API_URL, serviceMode);
  const local: LocalTargets = {
    wallet: loopbackTarget(wallet), matching: loopbackTarget(matching), offer: loopbackTarget(offer),
    fee: loopbackTarget(fee), deposit: loopbackTarget(deposit), transfer: loopbackTarget(transfer),
  };
  const proxy: Record<string, string | ProxyOptions> = {
    '^/api/v1/deposits(?:\\?.*)?$': deposit,
    '^/api/v1/admin/deposits(?:/[0-9a-fA-F-]{36}(?:/(?:approve|reject|wallet-credit/retry))?)?(?:\\?.*)?$': deposit,
    '^/api/v1/admin/transfers(?:/[0-9a-fA-F-]{36}(?:/refund)?)?(?:\\?.*)?$': transfer,
    '^/internal/admin/exchanges(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': matching,
    '^/internal/admin/transactions(?:/[0-9a-fA-F-]{36}/(?:history|participant-fees))?(?:\\?.*)?$': settlement,
    '^/api/v1/exchanges(?:/quote|/[0-9a-fA-F-]{36})?(?:\\?.*)?$': matching,
    '^/api/v1/admin/fees/configs(?:\\?.*)?$': fee,
    ['^/api/v1/admin/fees/(?:configs/(?:preview|' + uuidSegment + '/activate)|rounding)$']: fee,
    ['^/api/v1/admin/offers(?:/' + uuidSegment + '/cancel|\\?.*)?$']: offer,
    '^/api/v1/offers/marketplace/cursor(?:\\?.*)?$': offer,
    '^/api/v2/offers(?:\\?.*)?$': offer,
    '^/api/v1/users(?:/me)?(?:\\?.*)?$': user,
    '^/api/v1/admin/users(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': user,
    '^/internal/wallets/currencies(?:\\?.*)?$': wallet,
    '^/internal/wallets/users/[0-9a-fA-F-]{36}(?:/availability|/ledger)?(?:\\?.*)?$': wallet,
  };
  if (local.wallet && adminId) proxy['^/api/v1/admin/wallets/revenue(?:\\?.*)?$'] = { target: local.wallet, changeOrigin: true };
  if (local.fee) proxy['^/api/v1/fees/(?:preview|settlements/participant-preview)$'] = { target: local.fee, changeOrigin: true };
  if (local.matching) {
    proxy[offerMatchHistoryRoute + '(?:\\?.*)?$'] = { target: local.matching, changeOrigin: true };
    if (adminId) {
      proxy[caseRoute + '(?:\\?.*)?$'] = { target: local.matching, changeOrigin: true };
      proxy[caseCommandRoute] = { target: local.matching, changeOrigin: true };
    }
  }
  if (local.deposit) proxy[depositRecoveryRoute] = { target: local.deposit, changeOrigin: true };
  if (local.deposit && adminId) proxy[depositPaymentRoute] = { target: local.deposit, changeOrigin: true };
  if (local.transfer && adminId) proxy[transferPayoutRoute] = { target: local.transfer, changeOrigin: true };
  if (local.offer && adminId) {
    proxy[offerRecoveryRoute + '(?:\\?.*)?$'] = { target: local.offer, changeOrigin: true };
  }
  const serverProxy = { ...proxy };
  if (dashboardPort) {
    if (local.matching && adminId) serverProxy[roundingRoute] = local.matching;
    if (local.transfer) serverProxy[withdrawalRoute] = local.transfer;
    // Each gateway validates Host against its own service port.
    for (const [pattern, target] of Object.entries(serverProxy)) {
      if (typeof target === 'string') serverProxy[pattern] = { target, changeOrigin: true };
    }
  }
  const localApiRoutes: Plugin = {
    name: 'local-api-routes',
    configureServer: (server) => restrictApiRoutes(server.middlewares, adminId, local, dashboardPort),
    configurePreviewServer: (server) => restrictApiRoutes(server.middlewares, adminId, local),
  };

  return {
    plugins: [localApiRoutes, react()],
    define: {
      'import.meta.env.FULL_AMOUNT_LABEL': JSON.stringify(dashboardPort ? label : ''),
      __FEE_CURRENCIES__: 'null',
    },
    server: { host: '127.0.0.1', proxy: serverProxy, ...(dashboardPort ? { port: dashboardPort, strictPort: true } : {}) },
    preview: { host: '127.0.0.1', proxy },
  };
});
