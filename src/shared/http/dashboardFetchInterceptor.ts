const listeners = new Set<() => void>();
let pendingRequests = 0;
let installed = false;

/** Return whether a dashboard fetch is waiting for a response or rejection. */
export function hasPendingDashboardRequests(): boolean {
  return pendingRequests > 0;
}

/** Call the listener when dashboard fetch activity starts or ends and return its unsubscribe function. */
export function subscribeToDashboardRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Update the in-flight count and notify subscribers when it crosses zero. */
function updatePendingRequests(change: 1 | -1): void {
  const wasPending = hasPendingDashboardRequests();
  pendingRequests += change;
  if (hasPendingDashboardRequests() !== wasPending) {
    listeners.forEach((listener) => listener());
  }
}

/** Resolve the fetch target as the browser does and match the dashboard's same-origin API routes. */
function isDashboardRequest(input: RequestInfo | URL): boolean {
  try {
    const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
    return url.origin === window.location.origin
      && url.pathname !== '/api/v1/session' // Session checks manage their own state, including silent revalidation.
      && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/internal/'));
  } catch {
    // Fetch still handles any invalid input with its normal error behavior.
    return false;
  }
}

/** Track a request until fetch settles and forward the original response or rejection. */
async function trackRequest(send: typeof fetch, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  updatePendingRequests(1);
  try {
    return await send(input, init);
  } finally {
    updatePendingRequests(-1);
  }
}

/** Observe the dashboard's native fetch calls once, before the app starts making requests. */
export function installDashboardFetchInterceptor(): void {
  if (installed) return;

  const send = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (isDashboardRequest(input)) return trackRequest(send, input, init);
    return send(input, init);
  };
  installed = true;
}
