import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { isAllowedLoopbackRequest, isAllowedLocalWriteOrigin } from './localProxyOrigin';
import proxyDefaults from './proxy-defaults.json';

const uuidSegment = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const uuidPattern = new RegExp(`^${uuidSegment}$`);
const depositRecoveryRoute = '^/api/v1/admin/deposits/' + uuidSegment + '/wallet-credit/recover$';
const depositRecoveryPath = new RegExp(depositRecoveryRoute);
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

/**
 * Permit the local dashboard routes, attach configured identities and trace case reads and commands.
 * @param offerMatchHistoryEnabled whether Matching has a loopback origin for offer history and capacity
 * @param depositRecoveryEnabled whether the configured Deposit target is a loopback origin
 * @param caseReaderId local case operator UUID enabled for a valid loopback Matching origin
 * @param offerRecoveryAdminId local operator UUID enabled for a valid loopback Offer origin
 * @param revenueReaderId server-configured fee admin for the loopback Wallet report
 * @param previewEnabled whether the Fee preview service is local
 * @param rehearsalPort dedicated local or performance port, never set during ordinary development
 */
function restrictApiRoutes(middlewares: Connect.Server, feeAdminUserId: string | undefined, offerAdminUserId: string | undefined,
  depositAdminId: string | undefined, transferAdminId: string | undefined, offerMatchHistoryEnabled: boolean, depositRecoveryEnabled: boolean,
  caseReaderId?: string, offerRecoveryAdminId?: string, revenueReaderId?: string, previewEnabled = false, rehearsalPort?: number) {
  middlewares.use((req, res, next) => {
    // The project does not otherwise need Node's ambient type package.
    const request = req as unknown as {
      url?: string; method?: string; headers: Record<string, string | undefined>; socket?: { remoteAddress?: string };
    };
    const path = (request.url || '').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/internal/')) return next();
    if (rehearsalPort) {
      const { host, origin, referer, 'sec-fetch-site': site } = request.headers;
      if (host !== '127.0.0.1:' + rehearsalPort || !isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site)
          || (referer !== undefined && !referer.startsWith('http://' + host + '/'))
          || (request.method !== 'GET' && !isAllowedLocalWriteOrigin(origin, host))) {
        res.statusCode = 403;
        res.end('Use the same local dashboard origin.');
        return;
      }
      // Never forward browser credentials, simulated authority, method overrides or service identity.
      const allowed = ['host', 'origin', 'accept', 'content-type', 'content-length', 'transfer-encoding',
        'x-user-id', 'x-correlation-id', 'idempotency-key'];
      for (const key of Object.keys(request.headers)) if (!allowed.includes(key)) delete request.headers[key];
      if (path.startsWith('/api/v1/admin/fees/') && request.method !== 'GET') {
        res.statusCode = 403;
        res.end('Test pricing is read-only.');
        return;
      }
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
    const preview = path === '/api/v1/fees/preview' && request.method === 'POST' && request.url === path;
    if (report || preview) {
      const { host, origin, 'sec-fetch-site': site, 'x-correlation-id': supplied } = request.headers;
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
      if (report ? !revenueReaderId : !previewEnabled) {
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
      // Do not relay browser credentials, identity or method overrides to either service.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host' && !(preview && ['content-length', 'transfer-encoding'].includes(header))) delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-correlation-id'] = correlationId;
      if (report) request.headers['x-admin-user-id'] = revenueReaderId;
      else request.headers['content-type'] = 'application/json';
      return next();
    }
    if (offerMatchHistoryPath.test(path) && request.method === 'GET') {
      const { host, origin, 'sec-fetch-site': fetchSite } = request.headers;
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, fetchSite)) {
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
      if (!offerMatchHistoryEnabled) {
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
    const caseCommand = (caseCommandPath.test(path) || (rehearsalPort && roundingPath.test(path)))
      && request.url === path && request.method === 'POST';
    if ((caseReadPath.test(path) && request.method === 'GET') || caseCommand) {
      const { host, origin, 'sec-fetch-site': fetchSite, 'x-correlation-id': suppliedReference } = request.headers;
      const correlationId = typeof suppliedReference === 'string' && uuidPattern.test(suppliedReference)
        ? suppliedReference : crypto.randomUUID();
      res.setHeader('X-Correlation-Id', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) console.warn('Matching case request failed', { correlationId, path, status: res.statusCode });
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, fetchSite)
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
      if (!caseReaderId) {
        res.statusCode = 503;
        res.end('The local operations case reader is unavailable.');
        return;
      }
      // Forward the configured local case reader identity and strip browser-supplied identities.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host') delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-admin-user-id'] = caseReaderId;
      request.headers['x-correlation-id'] = correlationId;
      return next();
    }
    const startOfferRecovery = path.endsWith('/recoveries');
    const writeOfferRecovery = startOfferRecovery || path.endsWith('/resume');
    if (offerRecoveryPath.test(path) && request.method === (writeOfferRecovery ? 'POST' : 'GET')) {
      const { host, origin, 'sec-fetch-site': fetchSite, 'idempotency-key': recoveryKey,
        'x-correlation-id': suppliedReference } = request.headers;
      const correlationId = typeof suppliedReference === 'string' && uuidPattern.test(suppliedReference)
        ? suppliedReference : crypto.randomUUID();
      res.setHeader('X-Correlation-Id', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) {
          console.warn('Offer recovery request failed', { correlationId, method: request.method, path, status: res.statusCode });
        }
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, fetchSite)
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
      if (!offerRecoveryAdminId) {
        res.statusCode = 503;
        res.end('Set a valid OFFER_ADMIN_USER_ID and a loopback OFFER_API_URL for local Offer recovery.');
        return;
      }
      // Derive the local operator identity on the proxy, independently of browser headers.
      for (const header of Object.keys(request.headers)) {
        if (header !== 'host') delete request.headers[header];
      }
      request.headers.accept = 'application/json';
      request.headers['x-admin-user-id'] = offerRecoveryAdminId;
      request.headers['x-correlation-id'] = correlationId;
      if (startOfferRecovery && typeof recoveryKey === 'string') request.headers['idempotency-key'] = recoveryKey;
      return next();
    }
    // Recovery alone can issue a new credit. Forward only the verified local identity and JSON framing.
    if (depositRecoveryPath.test(path) && request.method === 'POST' && request.url === path) {
      const { host, origin, 'sec-fetch-site': site, 'x-correlation-id': supplied } = request.headers;
      const correlationId = supplied && uuidPattern.test(supplied) ? supplied : crypto.randomUUID();
      res.setHeader('X-Correlation-ID', correlationId);
      res.once('finish', () => {
        if (res.statusCode >= 400) console.warn('Deposit recovery failed', { correlationId, status: res.statusCode });
      });
      if (!isAllowedLoopbackRequest(request.socket?.remoteAddress, host, origin, site) || !isAllowedLocalWriteOrigin(origin, host)) {
        res.statusCode = 403;
        res.end('Local same-origin request required.');
        return;
      }
      if (!depositRecoveryEnabled || !depositAdminId || !uuidPattern.test(depositAdminId)) {
        res.statusCode = 503;
        res.end('Deposit recovery is unavailable.');
        return;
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
      request.headers['x-user-id'] = depositAdminId;
      request.headers['x-user-role'] = 'ADMIN';
      return next();
    }
    const routes: Array<[RegExp, string]> = [
      [/^\/api\/v1\/users$/, 'POST'],
      [/^\/api\/v1\/users\/me$/, 'PATCH'],
      [/^\/api\/v1\/deposits$/, 'POST'],
      [/^\/api\/v1\/admin\/users(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/internal\/wallets\/currencies$/, 'GET'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}$/, 'POST'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}\/availability$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'POST'],
      [/^\/api\/v1\/admin\/fees\/configs\/[0-9a-fA-F-]{36}\/activate$/, 'PATCH'],
      [/^\/api\/v1\/admin\/fees\/calculations$/, 'GET'],
      [/^\/api\/v2\/offers$/, 'POST'],
      [/^\/api\/v1\/offers\/marketplace\/cursor$/, 'GET'],
      [/^\/api\/v1\/admin\/offers$/, 'GET'],
      [/^\/api\/v1\/admin\/offers\/[0-9a-fA-F-]{36}\/cancel$/, 'POST'],
      [/^\/api\/v1\/admin\/deposits(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/api\/v1\/admin\/deposits\/[0-9a-fA-F-]{36}\/(?:approve|reject|wallet-credit\/retry)$/, 'POST'],
      [/^\/api\/v1\/admin\/transfers(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/api\/v1\/admin\/transfers\/[0-9a-fA-F-]{36}\/(?:retry|refund)$/, 'POST'],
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
    if (routes.some(([pattern, method]) => pattern.test(path) && request.method === method)) {
      // Require same-origin browser requests for the existing deposit and transfer actions.
      if (request.method === 'POST' && (path === '/api/v1/deposits' || /^\/api\/v1\/admin\/(?:deposits|transfers)\//.test(path))
          && !isAllowedLocalWriteOrigin(request.headers.origin, request.headers.host)) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ code: 'INVALID_ORIGIN', message: 'This action requires a same-origin local request.' }));
        return;
      }
      if (request.method === 'PATCH' && path === '/api/v1/users/me' && !isAllowedLocalWriteOrigin(request.headers.origin, request.headers.host)) {
        res.statusCode = 403; res.end('Same-origin request required'); return;
      }
      if (request.method === 'PATCH' && path === '/api/v1/users/me' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.headers['x-user-id'] || '')) {
        res.statusCode = 400; res.end('Select a valid user'); return;
      }
      if (path === '/api/v1/deposits') {
        delete request.headers['x-admin-id'];
        delete request.headers['x-user-role'];
        if (!request.headers['x-user-id'] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.headers['x-user-id'])) {
          res.statusCode = 400; res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'USER_IDENTITY_NOT_CONFIGURED', message: 'Select a valid user.' })); return;
        }
      }
      if (path.startsWith('/api/v1/admin/deposits') || path.startsWith('/api/v1/admin/transfers')) {
        // These identities are local placeholders; an authenticated gateway is required in production.
        delete request.headers['x-user-id'];
        delete request.headers['x-user-role'];
        delete request.headers['x-admin-id'];
        const isDeposit = path.startsWith('/api/v1/admin/deposits');
        const admin = isDeposit ? depositAdminId : transferAdminId;
        if (!admin || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(admin)) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'ADMIN_IDENTITY_NOT_CONFIGURED', message: `Set a valid ${isDeposit ? 'DEPOSIT_ADMIN_USER_ID' : 'TRANSFER_ADMIN_USER_ID'} and restart the dashboard.` }));
          return;
        }
        if (isDeposit) { request.headers['x-user-id'] = admin; request.headers['x-user-role'] = 'ADMIN'; }
        else request.headers['x-admin-id'] = admin;
      }
      if (path.startsWith('/internal/admin/')) {
        // Internal admin endpoints rely on a trusted network, never caller-supplied identities.
        delete request.headers['x-admin-id'];
        delete request.headers['x-user-id'];
        delete request.headers['x-service-name'];
      }
      if (path.startsWith('/api/v1/admin/fees/')) {
        // These headers are placeholders only; this bridge is for local development.
        delete request.headers['x-admin-user-id'];
        delete request.headers['x-admin-user'];
        if (path === '/api/v1/admin/fees/calculations') request.headers['x-admin-user'] = 'true';
        if (request.method === 'POST' || request.method === 'PATCH') {
          if (!feeAdminUserId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(feeAdminUserId)) {
            res.statusCode = 503;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ code: 'ADMIN_IDENTITY_NOT_CONFIGURED', message: 'Set a valid FEE_ADMIN_USER_ID and restart the dashboard before changing fee configurations.' }));
            return;
          }
          request.headers['x-admin-user-id'] = feeAdminUserId;
        }
      }
      if (path.startsWith('/api/v1/admin/offers')) {
        // The local admin identity is a placeholder, not authentication or authorization.
        delete request.headers['x-admin-id'];
        delete request.headers['x-user-id'];
        if (!offerAdminUserId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offerAdminUserId)) {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ code: 'ADMIN_IDENTITY_NOT_CONFIGURED', message: 'Set a valid OFFER_ADMIN_USER_ID and restart the dashboard to manage offers.' }));
          return;
        }
        request.headers['x-admin-id'] = offerAdminUserId;
      }
      if (path === '/api/v2/offers' || path === '/api/v1/offers/marketplace/cursor' || path.startsWith('/api/v1/exchanges')) {
        // Creation and discovery act on the selected user, not the administrative placeholder.
        delete request.headers['x-admin-id'];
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

// These routes are a local-development bridge, not an authenticated API gateway.
// Keep the list narrow: Wallet's other internal endpoints must not be exposed.
/** Configure the local dev and preview proxies from environment overrides and external defaults. */
export default defineConfig(({ mode, command, isPreview }) => {
  const rehearsal = mode === 'fma-local' || mode === 'fma-performance';
  if (rehearsal && (command !== 'serve' || isPreview)) throw new Error('Full-amount modes require the development server.');
  const rehearsalPort = rehearsal ? (mode === 'fma-local' ? 5183 : 5184) : undefined;
  const env = loadEnv(mode, '.', ['USER_API_URL', 'WALLET_API_URL', 'FEE_API_URL', 'FEE_ADMIN_USER_ID', 'OFFER_API_URL', 'OFFER_ADMIN_USER_ID', 'MATCHING_API_URL', 'MATCHING_OPERATIONS_CASES_READER_ID', 'SETTLEMENT_API_URL', 'DEPOSIT_API_URL', 'DEPOSIT_ADMIN_USER_ID', 'TRANSFER_API_URL', 'TRANSFER_ADMIN_USER_ID']);
  if (rehearsal) {
    // Ignore ambient overrides to prevent a mixed stack or an accidental write to normal local data.
    for (const key of Object.keys(proxyDefaults)) {
      if (key.endsWith('_API_URL')) env[key] = mode === 'fma-local' ? 'http://127.0.0.1:19180' : 'http://127.0.0.1:19280';
    }
    for (const key of ['FEE_ADMIN_USER_ID', 'DEPOSIT_ADMIN_USER_ID', 'TRANSFER_ADMIN_USER_ID',
      'OFFER_ADMIN_USER_ID', 'MATCHING_OPERATIONS_CASES_READER_ID']) env[key] = '11111111-1111-4111-8111-111111111111';
  }
  const user = env.USER_API_URL || proxyDefaults.USER_API_URL;
  const wallet = env.WALLET_API_URL || proxyDefaults.WALLET_API_URL;
  const fee = env.FEE_API_URL || proxyDefaults.FEE_API_URL;
  const offer = env.OFFER_API_URL || proxyDefaults.OFFER_API_URL;
  const matching = env.MATCHING_API_URL || proxyDefaults.MATCHING_API_URL;
  const settlement = env.SETTLEMENT_API_URL || proxyDefaults.SETTLEMENT_API_URL;
  const deposit = env.DEPOSIT_API_URL || proxyDefaults.DEPOSIT_API_URL;
  const transfer = env.TRANSFER_API_URL || proxyDefaults.TRANSFER_API_URL;
  const depositRecoveryTarget = loopbackTarget(deposit);
  const revenueTarget = loopbackTarget(wallet);
  const previewTarget = loopbackTarget(fee);
  const revenueReaderId = revenueTarget && uuidPattern.test(env.FEE_ADMIN_USER_ID ?? '') ? env.FEE_ADMIN_USER_ID : undefined;
  const matchingLoopbackTarget = loopbackTarget(matching);
  const caseReaderId = matchingLoopbackTarget && uuidPattern.test(env.MATCHING_OPERATIONS_CASES_READER_ID ?? '')
    ? env.MATCHING_OPERATIONS_CASES_READER_ID : undefined;
  const offerRecoveryTarget = loopbackTarget(offer);
  const offerRecoveryAdminId = offerRecoveryTarget && uuidPattern.test(env.OFFER_ADMIN_USER_ID ?? '')
    ? env.OFFER_ADMIN_USER_ID : undefined;
  const proxy: Record<string, string | ProxyOptions> = {
    '^/api/v1/deposits(?:\\?.*)?$': deposit,
    '^/api/v1/admin/deposits(?:/[0-9a-fA-F-]{36}(?:/(?:approve|reject|wallet-credit/retry))?)?(?:\\?.*)?$': deposit,
    '^/api/v1/admin/transfers(?:/[0-9a-fA-F-]{36}(?:/(?:retry|refund))?)?(?:\\?.*)?$': transfer,
    '^/internal/admin/exchanges(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': matching,
    '^/internal/admin/transactions(?:/[0-9a-fA-F-]{36}/(?:history|participant-fees))?(?:\\?.*)?$': settlement,
    '^/api/v1/exchanges(?:/quote|/[0-9a-fA-F-]{36})?(?:\\?.*)?$': matching,
    '^/api/v1/admin/fees/': fee,
    '^/api/v1/admin/offers(?:/[0-9a-fA-F-]{36}/cancel)?(?:\\?.*)?$': offer,
    '^/api/v1/offers/marketplace/cursor(?:\\?.*)?$': offer,
    '^/api/v2/offers(?:\\?.*)?$': offer,
    '^/api/v1/users(?:/me)?(?:\\?.*)?$': user,
    '^/api/v1/admin/users(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': user,
    '^/internal/wallets/currencies(?:\\?.*)?$': wallet,
    '^/internal/wallets/users/[0-9a-fA-F-]{36}(?:/availability|/ledger)?(?:\\?.*)?$': wallet,
  };
  if (revenueTarget && revenueReaderId) proxy['^/api/v1/admin/wallets/revenue(?:\\?.*)?$'] = { target: revenueTarget, changeOrigin: true };
  if (previewTarget) proxy['^/api/v1/fees/preview$'] = { target: previewTarget, changeOrigin: true };
  if (matchingLoopbackTarget) {
    proxy[offerMatchHistoryRoute + '(?:\\?.*)?$'] = { target: matchingLoopbackTarget, changeOrigin: true };
    if (caseReaderId) {
      proxy[caseRoute + '(?:\\?.*)?$'] = { target: matchingLoopbackTarget, changeOrigin: true };
      proxy[caseCommandRoute] = { target: matchingLoopbackTarget, changeOrigin: true };
    }
  }
  if (depositRecoveryTarget) proxy[depositRecoveryRoute] = { target: depositRecoveryTarget, changeOrigin: true };
  if (offerRecoveryTarget && offerRecoveryAdminId) {
    proxy[offerRecoveryRoute + '(?:\\?.*)?$'] = { target: offerRecoveryTarget, changeOrigin: true };
  }
  if (rehearsal) {
    proxy[roundingRoute] = matching;
    proxy[withdrawalRoute] = transfer;
    // Strip the validated dashboard Origin before forwarding to the distinct loopback service port.
    for (const pattern of Object.keys(proxy)) {
      proxy[pattern] = { target: user, changeOrigin: true,
        configure(server) {
          server.on('proxyReq', request => request.removeHeader('origin'));
        },
      };
    }
  }
  const localApiRoutes: Plugin = {
    name: 'local-api-routes',
    configureServer: (server) => restrictApiRoutes(server.middlewares, env.FEE_ADMIN_USER_ID, env.OFFER_ADMIN_USER_ID,
      env.DEPOSIT_ADMIN_USER_ID, env.TRANSFER_ADMIN_USER_ID, Boolean(matchingLoopbackTarget), Boolean(depositRecoveryTarget),
      caseReaderId, offerRecoveryAdminId, revenueReaderId, Boolean(previewTarget), rehearsalPort),
    configurePreviewServer: (server) => restrictApiRoutes(server.middlewares, env.FEE_ADMIN_USER_ID, env.OFFER_ADMIN_USER_ID,
      env.DEPOSIT_ADMIN_USER_ID, env.TRANSFER_ADMIN_USER_ID, Boolean(matchingLoopbackTarget), Boolean(depositRecoveryTarget),
      caseReaderId, offerRecoveryAdminId, revenueReaderId, Boolean(previewTarget)),
  };

  return {
    plugins: [localApiRoutes, react()],
    server: { host: '127.0.0.1', proxy, ...(rehearsalPort ? { port: rehearsalPort, strictPort: true } : {}) },
    preview: { host: '127.0.0.1', proxy },
  };
});
