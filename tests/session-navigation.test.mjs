import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

/** Load each build's actual route catalogue without starting a development proxy. */
async function routesFor(mode) {
  const server = await createServer({
    mode, configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  after(() => server.close());
  const { AppRoutes } = await server.ssrLoadModule('/src/app/routes.tsx');
  const { ColorModeProvider } = await server.ssrLoadModule('/src/shared/theme/ColorModeContext.tsx');
  return { AppRoutes, ColorModeProvider };
}
const verification = await routesFor('fee-history-verification');
const ordinary = await routesFor('production');

/** Render the real workspace and verify its links and route decisions agree for the supplied grants. */
function workspace(path, roles, permissions, { AppRoutes, ColorModeProvider } = verification) {
  const session = {
    account: { id: '00000000-0000-4000-8000-000000000001', email: 'admin@finark.test', accountType: 'ADMIN' },
    roles, permissions, csrf: 'private-test-form-value',
  };
  const client = new QueryClient();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(ColorModeProvider, null, createElement(MemoryRouter, { initialEntries: [path] },
      createElement(AppRoutes, { session, signOut() {}, recheck() {} })))));
  client.clear();
  assert.match(html, /aria-label="Account menu"/);
  assert.match(html, /href="\/account"/);
  assert.doesNotMatch(html, /private-test-form-value|href="\/(?:fees(?!\/history")|offers|deposits|transfers|users-wallets|transactions)/);
  return html;
}

test('a current grant enables just Fee history in the verification build', () => {
  const html = workspace('/account', ['FINANCE_ADMIN', 'AUDITOR'], ['fee.history.read']);
  assert.match(html, /FINANCE_ADMIN/);
  assert.match(html, /AUDITOR/);
  assert.match(html, /fee\.history\.read/);
  assert.match(html, /href="\/fees\/history"/);
  assert.match(workspace('/fees/history', [], ['fee.history.read']), /Fee calculation history/);
});

test('account-only administrators have a workspace without inferred grants', () => {
  const html = workspace('/account', ['SUPPORT_ADMIN'], []);
  assert.match(html, /SUPPORT_ADMIN/);
  assert.match(html, /Your access is limited to this account/);
  assert.doesNotMatch(html, /fee\.history\.read/);
});

test('unapproved deep links cannot mount a business page even with a role and permission', () => {
  for (const path of ['/deposits/new', '/users-wallets/123', '/offers', '/overview']) {
    assert.match(workspace(path, ['SUPER_ADMIN'], ['fee.history.read']), /Page unavailable/);
  }
});

test('a role, a similar permission or an ordinary build cannot open or advertise the read', () => {
  for (const html of [
    workspace('/fees/history?referenceId=private-selector', ['FINANCE_ADMIN', 'SUPER_ADMIN', 'AUDITOR'], []),
    workspace('/fees/history', ['SUPPORT_ADMIN'], ['fee.history.read.all']),
    workspace('/fees/history', ['FINANCE_ADMIN'], ['fee.history.read'], ordinary),
  ]) {
    assert.match(html, /Page unavailable/);
    assert.doesNotMatch(html, /href="\/fees\/history"|Find calculations|private-selector/);
  }
});
