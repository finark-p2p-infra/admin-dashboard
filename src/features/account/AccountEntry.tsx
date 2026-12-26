import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { checkSession, type AccountState } from './api/session';
import SignInEntry from './SignInEntry';

const checking = { state: 'checking' } as const;

/** A visible window may have lost focus to another window signing in to the same project. */
function activeDocument() {
  return !document.hidden && document.hasFocus();
}

/** Keep one decision per document. Never reuse account data across logins or project origins. */
export default function AccountEntry() {
  const [result, setResult] = useState<AccountState>(checking);
  const current = useRef<AbortController | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  /** Retire both the in-flight read and any timer belonging to this login. */
  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
    window.clearTimeout(expiry.current);
  }, []);

  /** Start empty and accept only this arrival's response, even if an older read ignores cancellation. */
  const verify = useCallback(async () => {
    cancel();
    setResult(checking);
    if (!activeDocument()) return;
    const controller = new AbortController();
    current.current = controller;
    const next = await checkSession(controller.signal);
    if (controller.signal.aborted) return;
    if (!activeDocument()) {
      cancel();
      return;
    }
    if (next.state === 'verified') {
      // A deadline hides the account locally. It must never start a renewal or another read.
      const remaining = next.expiresAt - Date.now();
      if (remaining <= 0) return setResult({ state: 'unavailable' });
      expiry.current = window.setTimeout(() => {
        if (!controller.signal.aborted) setResult({ state: 'unavailable' });
      }, remaining);
    }
    setResult(next);
  }, [cancel]);

  useLayoutEffect(() => {
    /** Clear synchronously before a browser snapshot or a login change in another tab. */
    function hide() {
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
      cancel();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', resume);
      window.removeEventListener('popstate', navigate);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [cancel, verify]);

  return <SignInEntry result={result} onRetry={verify} />;
}
