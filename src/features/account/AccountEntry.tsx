import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { checkSession, type SessionCheck } from './api/session';
import SignInEntry from './SignInEntry';

/** Recheck each arrival, including history restores. No session data survives a navigation. */
export default function AccountEntry() {
  const [state, setState] = useState<SessionCheck['state'] | 'checking'>('checking');
  const current = useRef<AbortController | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  /** Discard a superseded check and its deadline without extending the session. */
  const cancel = useCallback(() => {
    current.current?.abort();
    window.clearTimeout(expiry.current);
  }, []);

  /** Only the newest request on this page may reveal a verified result. */
  const verify = useCallback(async () => {
    cancel();
    setState('checking');
    const controller = new AbortController();
    current.current = controller;
    const result = await checkSession(controller.signal);
    if (controller.signal.aborted) return;
    if (result.state === 'verified') {
      expiry.current = window.setTimeout(() => setState('unavailable'), result.expiresAt - Date.now());
    }
    setState(result.state);
  }, [cancel]);

  useLayoutEffect(() => {
    /** Clear the rendered account before the browser can freeze it in the back-forward cache. */
    function hide() {
      cancel();
      flushSync(() => setState('checking'));
    }

    /** A restored document skips initial mount and must acquire a new decision. */
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void verify();
    }

    void verify();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    window.addEventListener('popstate', verify);
    return () => {
      cancel();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('popstate', verify);
    };
  }, [cancel, verify]);

  return <SignInEntry state={state} onRetry={verify} />;
}
