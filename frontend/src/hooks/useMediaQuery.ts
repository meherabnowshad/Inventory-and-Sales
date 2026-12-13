import { useEffect, useState } from 'react';

// Tailwind's md breakpoint: tables from here up, cards below
export const MD_UP_QUERY = '(min-width: 768px)';

function readMatch(query: string, fallback: boolean): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return fallback;
  return window.matchMedia(query).matches;
}

// true while the CSS media query matches, and updates when the window is resized.
// Where matchMedia does not exist (jsdom in tests) it returns `fallback`
export function useMediaQuery(query: string, fallback = true): boolean {
  const [matches, setMatches] = useState(() => readMatch(query, fallback));

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}
