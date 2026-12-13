import { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

export function MainLayout() {
  // Small screens: the sidebar is a slide-in menu, closed by default.
  // From lg (1024px) up it is always visible and this state has no effect
  const [isNavOpen, setIsNavOpen] = useState(false);
  const closeNav = useCallback(() => setIsNavOpen(false), []);

  // Escape closes the open menu
  useEffect(() => {
    if (!isNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsNavOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isNavOpen]);

  return (
    <div className="flex min-h-screen bg-[#f8f9fa] text-zinc-900">
      <Sidebar isOpen={isNavOpen} onClose={closeNav} />
      {/* Dark layer behind the open menu on small screens; a tap on it closes the menu */}
      {isNavOpen && (
        <div
          data-testid="nav-backdrop"
          aria-hidden="true"
          onClick={closeNav}
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      )}
      <div className="flex-1 flex flex-col min-w-0">
        <Header onMenuClick={() => setIsNavOpen(true)} isMenuOpen={isNavOpen} />
        <main className="flex-1 p-4 sm:p-6 md:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
