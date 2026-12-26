/** Only a matching server confirmation establishes success. A local block never can. */
export type LogoutResult = 'signed-out' | 'logout-pending' | 'logout-uncertain' | 'logout-blocked';

export interface PageLogout {
  blocked: () => boolean;
  beginRead: (signal: AbortSignal) => Promise<boolean>;
  currentRead: () => boolean;
  matches: (signal: AbortSignal) => Promise<boolean>;
  settled: () => Promise<void>;
  listen: (onBlock: () => void, onSuperseded: () => void) => () => void;
  submit: () => Promise<LogoutResult>;
}

const prefix = 'p2p-admin.logout.';
const maxLoginAge = 8 * 60 * 60 * 1000;

/** Expired logins cannot be restored. Remove only our old denial markers, never another feature's storage. */
function pruneBlocks(activeKey: string) {
  const cutoff = Date.now() - maxLoginAge;
  for (const key of Object.keys(localStorage)) {
    if (key === activeKey || !key.startsWith(prefix)) continue;
    const created = Number(localStorage.getItem(key));
    if (created > 0 && created < cutoff) localStorage.removeItem(key);
  }
}

/** Send only the proof from this document. The browser supplies Origin and the host-only cookie. */
async function sendLogout(proof: string): Promise<LogoutResult> {
  const response = await fetch('/api/v1/session/logout', {
    method: 'POST',
    headers: { Accept: 'application/json, application/problem+json', 'X-CSRF-Token': proof },
    // The page suppresses referrers. Preserve the exact Origin on this same-origin POST.
    referrerPolicy: 'strict-origin', credentials: 'same-origin', mode: 'same-origin',
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  // Chrome can expose an empty stream for 204. Check the bytes, not the stream object.
  if (response.status === 204 && (await response.arrayBuffer()).byteLength === 0) return 'signed-out';
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (response.status === 202 && type === 'application/json') {
    const body = await response.json();
    if (body?.status === 'REVOCATION_PENDING' && Object.keys(body).length === 1) return 'logout-pending';
  }
  return 'logout-uncertain';
}

/** Read only a single page-bound proof. Never adopt a replacement when the cookie changes. */
function pageProof(page: Document) {
  const tags = page.head.querySelectorAll<HTMLMetaElement>('meta[name="logout-csrf"]');
  return tags.length === 1 ? tags[0].content : '';
}

/**
 * Bind this uncached HTML document to one login. No proof, account data or result is persisted.
 * @returns A sign-out and read guard, or no capability if the page cannot bind safely.
 */
export async function bindPageLogout(): Promise<PageLogout | undefined> {
  const proof = pageProof(document);
  // A canonical unpadded 32-byte proof has two zero padding bits in its final digit.
  if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(proof) || !navigator.locks) return;

  try {
    // Role changes can replace the view ID. The sealed page proof stays stable for this login only.
    const input = new TextEncoder().encode(prefix + proof);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    const key = prefix + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    pruneBlocks(key);
    // Reserve more bytes than the eventual denial needs before displaying an account.
    // A leading zero denotes a reservation, never a grant. A denial is never overwritten.
    if (localStorage.getItem(key) === null) {
      await navigator.locks.request(key, () => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, '0' + Date.now());
      });
    }

    /** Only an intact reservation permits another read. A missing marker or storage failure blocks it. */
    function reservation() {
      try {
        const value = localStorage.getItem(key);
        if (value?.startsWith('0') && Number.isSafeInteger(Number(value)) && Number(value) > 0) return value;
      } catch {
        // An unreadable marker cannot establish that sign-out has not started.
      }
    }

    /** Recheck even if a sibling's storage event is still queued. */
    function blocked() {
      return !reservation();
    }

    let latest: string | undefined;
    /** Test the shared read order again after every asynchronous verification step. */
    function currentRead() {
      return latest !== undefined && latest === reservation();
    }

    return {
      blocked,
      currentRead,
      /** Advance the existing marker under the logout lock, without keeping a lock during the read. */
      async beginRead(signal) {
        latest = undefined;
        try {
          return await navigator.locks.request(key, () => {
            const previous = reservation();
            if (signal.aborted || !previous) return false;
            // Concurrent checks may start in the same millisecond, even with a frozen test clock.
            const next = Math.max(Date.now(), Number(previous) + 1);
            if (!Number.isSafeInteger(next)) return false;
            const marker = '0' + next;
            localStorage.setItem(key, marker);
            latest = marker;
            return true;
          });
        } catch {
          return false;
        }
      },
      /** A refocused tab can have a different login cookie. Confirm the original proof after each read. */
      async matches(signal) {
        try {
          const response = await fetch('/', {
            headers: { Accept: 'text/html' }, mode: 'same-origin', credentials: 'same-origin',
            cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          });
          if (response.status !== 200 || response.headers.get('Content-Type')?.split(';')[0] !== 'text/html') {
            return false;
          }
          const page = new DOMParser().parseFromString(await response.text(), 'text/html');
          return pageProof(page) === proof;
        } catch {
          return false;
        }
      },
      /** Withhold the fresh sign-in link in other tabs until the old POST releases its lock. */
      async settled() {
        await navigator.locks.request(key, { mode: 'shared' }, () => undefined);
      },
      /** Sibling checks hide older roles. Only a denial marker starts the sign-out wait. */
      listen(onBlock, onSuperseded) {
        /** Re-read the marker so a queued notification cannot invalidate a newer local check. */
        function changed(event: StorageEvent) {
          if (event.key !== null && event.key !== key) return;
          if (event.key === null || !event.newValue?.startsWith('0') || blocked()) onBlock();
          else if (latest && !currentRead()) onSuperseded();
        }
        window.addEventListener('storage', changed);
        return () => window.removeEventListener('storage', changed);
      },
      /** Serialize tabs before the first possible send. Even a lost response leaves the block in place. */
      async submit() {
        try {
          return await navigator.locks.request(key, async (): Promise<LogoutResult> => {
            if (blocked()) return 'logout-blocked';
            localStorage.setItem(key, String(Date.now()));
            return sendLogout(proof);
          });
        } catch {
          // A timeout, invalid reply or missing acknowledgement must not trigger another POST.
          return 'logout-uncertain';
        }
      },
    };
  } catch {
    return undefined;
  }
}
