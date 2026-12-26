import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { PageLogout } from './api/logout';
import { checkSession, type AccountState } from './api/session';
import SignInEntry from './SignInEntry';
import VerifiedDashboard from './VerifiedDashboard';

const checking = { state: 'checking' } as const;

/** A visible window may have lost focus to another window signing in to the same project. */
function activeDocument() {
  return !document.hidden && document.hasFocus();
}

/**
 * Keep one decision per document. Never reuse account data across logins or project origins.
 * @param logout The capability bound to this page, absent on an anonymous sign-in entry.
 */
export default function AccountEntry({ logout }: { logout?: PageLogout }) {
  const stopped = useRef(false);
  const [result, setResult] = useState<AccountState>(checking);
  const current = useRef<AbortController | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  /** Retire both the in-flight read and any timer belonging to this login. */
  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
    window.clearTimeout(expiry.current);
  }, []);

  /** Stop publication immediately. Ref guards also cover a second click before React renders. */
  const stop = useCallback((state: 'signing-out' | 'logout-waiting') => {
    stopped.current = true;
    cancel();
    setResult({ state });
    if (state === 'logout-waiting') {
      void logout?.settled().then(
        () => setResult({ state: 'logout-blocked' }),
        () => setResult({ state: 'logout-uncertain' }),
      );
    }
  }, [cancel, logout]);

  /** Submit once, even if the outcome is lost. Only this tab can report the server response. */
  async function signOut() {
    if (!logout || stopped.current) return;
    stop('signing-out');
    setResult({ state: await logout.submit() });
  }

  /** Accept only the newest read. Distinguish a first visit, a lost login and a confirmed logout. */
  const verify = useCallback(async () => {
    if (stopped.current) return;
    if (logout?.blocked()) return stop('logout-waiting');
    cancel();
    setResult(checking);
    if (!activeDocument()) return;
    const controller = new AbortController();
    current.current = controller;
    const next = await checkSession(controller.signal, logout);
    if (controller.signal.aborted) return;
    const matching = next.state !== 'verified' || (logout?.currentRead() && await logout.matches(controller.signal));
    if (controller.signal.aborted) return;
    if (logout?.blocked()) return stop('logout-waiting');
    if (!activeDocument()) {
      cancel();
      return;
    }
    if (next.state === 'throttled') {
      const { retryAt } = next;
      /** Enable explicit retry at the deadline. An early timer or long delay must never trigger a read. */
      function enableRetry() {
        if (controller.signal.aborted) return;
        const remaining = retryAt - Date.now();
        if (remaining > 0) {
          expiry.current = window.setTimeout(enableRetry, Math.min(remaining, 2_147_483_647));
          return;
        }
        current.current = null;
        setResult({ state: 'unavailable' });
      }
      setResult(next);
      enableRetry();
      return;
    }
    if (logout && !logout.currentRead()) return setResult({ state: 'unavailable' });
    if (next.state === 'signed-out') {
      return setResult({ state: logout ? 'expired' : 'welcome' });
    }
    if (next.state === 'verified') {
      // A deadline hides the account locally. It must never start a renewal or another read.
      const remaining = next.expiresAt - Date.now();
      if (!matching) return setResult({ state: 'login-changed' });
      if (remaining <= 0) return setResult({ state: 'expired' });
      expiry.current = window.setTimeout(() => {
        if (!controller.signal.aborted) setResult(previous =>
          previous.state === 'verified' ? { state: 'expired' } : previous);
      }, remaining);
    }
    setResult(next);
  }, [cancel, logout, stop]);

  useLayoutEffect(() => {
    const unlisten = logout?.listen(() => {
      if (!stopped.current) flushSync(() => stop('logout-waiting'));
    }, () => {
      // A sibling has started checking the same login. Never publish its data or retry on its behalf.
      if (!stopped.current) flushSync(() => setResult(previous =>
        previous.state === 'verified' ? { state: 'unavailable' } : previous));
    });

    /** Clear synchronously before a browser snapshot or a login change in another tab. */
    function hide() {
      if (stopped.current) return;
      cancel();
      flushSync(() => setResult(checking));
    }

    /** Focus and visibility events can describe one return. Share a single fresh check. */
    function resume() {
      if (!current.current && activeDocument()) void verify();
    }

    /** Hidden documents must not retain account data, including during a cached history restore. */
    function visibilityChanged() {
      if (document.hidden) hide();
      else resume();
    }

    /** A same-document history move can supersede a still-pending request. */
    function navigate() {
      hide();
      resume();
    }

    resume();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', resume);
    window.addEventListener('blur', hide);
    window.addEventListener('focus', resume);
    window.addEventListener('popstate', navigate);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      unlisten?.();
      cancel();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', resume);
      window.removeEventListener('popstate', navigate);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [cancel, logout, stop, verify]);

  // Unmount the entire protected tree for every pending or invalidated decision.
  if (result.state === 'verified') {
    return <VerifiedDashboard roles={result.roles} expiresAt={result.expiresAt} onSignOut={signOut} />;
  }
  return <SignInEntry result={result} onRetry={verify} onSignOut={logout ? signOut : undefined} />;
}
