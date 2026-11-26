import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

/** Permit only the local dashboard's required API methods and routes through the proxy. */
function restrictApiRoutes(middlewares: Connect.Server) {
  middlewares.use((req, res, next) => {
    // The project does not otherwise need Node's ambient type package.
    const request = req as unknown as { url?: string; method?: string };
    const path = (request.url || '').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/internal/')) return next();
    const routes: Array<[RegExp, string]> = [
      [/^\/api\/v1\/users$/, 'POST'],
      [/^\/api\/v1\/admin\/users(?:\/[0-9a-fA-F-]{36})?$/, 'GET'],
      [/^\/internal\/wallets\/currencies$/, 'GET'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}$/, 'POST'],
      [/^\/internal\/wallets\/users\/[0-9a-fA-F-]{36}\/availability$/, 'GET'],
    ];
    if (routes.some(([pattern, method]) => pattern.test(path) && request.method === method)) return next();
    res.statusCode = 404;
    res.end('API route not available');
  });
}

// These routes are a local-development bridge, not an authenticated API gateway.
// Keep the list narrow: Wallet's other internal endpoints must not be exposed.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['USER_API_URL', 'WALLET_API_URL']);
  const user = env.USER_API_URL || 'http://127.0.0.1:8081';
  const wallet = env.WALLET_API_URL || 'http://127.0.0.1:8080';
  const proxy: Record<string, string | ProxyOptions> = {
    '^/api/v1/users(?:\\?.*)?$': user,
    '^/api/v1/admin/users(?:/[0-9a-fA-F-]{36})?(?:\\?.*)?$': user,
    '^/internal/wallets/currencies(?:\\?.*)?$': wallet,
    '^/internal/wallets/users/[0-9a-fA-F-]{36}(?:/availability)?(?:\\?.*)?$': wallet,
  };
  const localApiRoutes: Plugin = {
    name: 'local-api-routes',
    configureServer: (server) => restrictApiRoutes(server.middlewares),
    configurePreviewServer: (server) => restrictApiRoutes(server.middlewares),
  };

  return {
    plugins: [localApiRoutes, react()],
    server: { host: '127.0.0.1', proxy },
    preview: { host: '127.0.0.1', proxy },
  };
});
