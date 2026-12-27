import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const { AppRoutes } = await loader.ssrLoadModule('/src/app/routes.tsx');
const { ColorModeProvider } = await loader.ssrLoadModule('/src/shared/theme/ColorModeContext.tsx');

/** Render the real workspace and verify its links and route decisions agree for the supplied grants. */
function workspace(path, roles, permissions) {
  const session = {
    account: { id: '00000000-0000-4000-8000-000000000001', email: 'admin@finark.test', accountType: 'ADMIN' },
    roles, permissions, csrf: 'private-test-form-value',
  };
  const html = renderToStaticMarkup(createElement(ColorModeProvider, null,
    createElement(MemoryRouter, { initialEntries: [path] }, createElement(AppRoutes, { session, signOut() {} }))));
  assert.match(html, /aria-label="Account menu"/);
  assert.match(html, /href="\/account"/);
  assert.doesNotMatch(html, /private-test-form-value|href="\/(?:fees|offers|deposits|transfers|users-wallets|transactions)/);
  return html;
}

test('combined permissions are visible without prematurely activating Fee history', () => {
  const html = workspace('/account', ['FINANCE_ADMIN', 'AUDITOR'], ['fee.history.read']);
  assert.match(html, /FINANCE_ADMIN/);
  assert.match(html, /AUDITOR/);
  assert.match(html, /fee\.history\.read/);
});

test('account-only administrators have a workspace without inferred grants', () => {
  const html = workspace('/account', ['SUPPORT_ADMIN'], []);
  assert.match(html, /SUPPORT_ADMIN/);
  assert.match(html, /Your access is limited to this account/);
  assert.doesNotMatch(html, /fee\.history\.read/);
});

test('unapproved deep links cannot mount a business page even with a role and permission', () => {
  for (const path of ['/fees/history', '/deposits/new', '/users-wallets/123', '/offers', '/overview']) {
    assert.match(workspace(path, ['SUPER_ADMIN'], ['fee.history.read']), /Page unavailable/);
  }
});
