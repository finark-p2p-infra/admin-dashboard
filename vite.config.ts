import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

/** Permit only the local dashboard's required API methods and routes through the proxy. */
function restrictApiRoutes(middlewares: Connect.Server, feeAdminUserId: string | undefined) {
  middlewares.use((req, res, next) => {
    // The project does not otherwise need Node's ambient type package.
    const request = req as unknown as { url?: string; method?: string; headers: Record<string, string | undefined> };
    const path = (request.url || '').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/internal/')) return next();
    const routes: Array<[RegExp, string]> = [
      [/^\/api\/v1\/users$/, 'POST'],
      [/^\/api\/v1\/admin\/users(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/internal\/wallets\/currencies$/, 'GET'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}$/, 'POST'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}\/availability$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'GET'],
      [/^\/api\/v1\/admin\/fees\/configs$/, 'POST'],
      [/^\/api\/v1\/admin\/fees\/configs\/[0-9a-fA-F-]{36}\/activate$/, 'PATCH'],
      [/^\/api\/v1\/admin\/fees\/calculations$/, 'GET'],
    ];
    if (routes.some(([pattern, method]) => pattern.test(path) && request.method === method)) {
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
      return next();
    }
    res.statusCode = 404;
    res.end('API route not available');
  });
}

// These routes are a local-development bridge, not an authenticated API gateway.
// Keep the list narrow: Wallet's other internal endpoints must not be exposed.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['USER_API_URL', 'WALLET_API_URL', 'FEE_API_URL', 'FEE_ADMIN_USER_ID']);
  const user = env.USER_API_URL || 'http://127.0.0.1:8081';
  const wallet = env.WALLET_API_URL || 'http://127.0.0.1:8080';
  const fee = env.FEE_API_URL || 'http://127.0.0.1:8085';
  const proxy: Record<string, string | ProxyOptions> = {
    '^/api/v1/admin/fees/': fee,
    '^/api/v1/users(?:\\?.*)?$': user,
    '^/api/v1/admin/users(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': user,
    '^/internal/wallets/currencies(?:\\?.*)?$': wallet,
    '^/internal/wallets/users/[0-9a-fA-F-]{36}(?:/availability)?(?:\\?.*)?$': wallet,
  };
  const localApiRoutes: Plugin = {
    name: 'local-api-routes',
    configureServer: (server) => restrictApiRoutes(server.middlewares, env.FEE_ADMIN_USER_ID),
    configurePreviewServer: (server) => restrictApiRoutes(server.middlewares, env.FEE_ADMIN_USER_ID),
  };

  return {
    plugins: [localApiRoutes, react()],
    server: { host: '127.0.0.1', proxy },
    preview: { host: '127.0.0.1', proxy },
  };
});
