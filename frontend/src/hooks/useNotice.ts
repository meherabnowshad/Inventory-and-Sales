import { useCallback, useEffect, useState } from 'react';

// How long a success message stays before it hides itself
export const NOTICE_TIMEOUT_MS = 4000;

// Success message shown at the top of a page after an action (save, deactivate, ...).
// It hides itself after NOTICE_TIMEOUT_MS; every showNotice call starts the time again, even with
// the same text, because each call stores a new object. clearNotice hides it at once (close
// button, search or filter change). Only success messages use this: error messages stay until
// the problem is fixed
export function useNotice(initialMessage: string | null = null) {
  const [notice, setNotice] = useState<{ message: string } | null>(() =>
    initialMessage ? { message: initialMessage } : null,
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_TIMEOUT_MS);
    // a newer message, a manual close or leaving the page cancels the old timer
    return () => window.clearTimeout(timer);
  }, [notice]);

  const showNotice = useCallback((message: string) => setNotice({ message }), []);
  const clearNotice = useCallback(() => setNotice(null), []);

  return { notice: notice?.message ?? null, showNotice, clearNotice };
}
