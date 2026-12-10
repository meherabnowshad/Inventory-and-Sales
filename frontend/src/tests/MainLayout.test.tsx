import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MainLayout } from '../components/layout/MainLayout';
import * as authContext from '../context/AuthContext';

// Small-screen menu: Header "Open menu" button, slide-in Sidebar, backdrop. jsdom has no screen
// width, so these tests check the open/closed state, not the md breakpoint itself
function renderLayout() {
  vi.spyOn(authContext, 'useAuth').mockReturnValue({
    user: {
      id: 1,
      name: 'Sadia Rahman',
      username: 'sadia',
      email: 'sadia@smartmart.local',
      role: 'Administrator',
    },
    logout: vi.fn(),
    hasRole: () => true,
  } as unknown as ReturnType<typeof authContext.useAuth>);

  return render(
    <MemoryRouter initialEntries={['/inventory']}>
      <Routes>
        <Route path="/" element={<MainLayout />}>
          <Route path="inventory" element={<p>Inventory page</p>} />
          <Route path="suppliers" element={<p>Suppliers page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const menuButton = () => screen.getByRole('button', { name: 'Open menu' });
const sidebar = () => document.getElementById('app-sidebar') as HTMLElement;

describe('MainLayout small-screen menu', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts closed and opens from the header menu button', () => {
    renderLayout();

    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(sidebar()).toHaveClass('-translate-x-full', 'invisible');
    expect(screen.queryByTestId('nav-backdrop')).not.toBeInTheDocument();

    fireEvent.click(menuButton());

    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    expect(sidebar()).toHaveClass('translate-x-0');
    expect(sidebar()).not.toHaveClass('invisible');
    expect(screen.getByTestId('nav-backdrop')).toBeInTheDocument();
  });

  it('closes with the close button, the backdrop and the Escape key', () => {
    renderLayout();

    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menuButton());
    fireEvent.click(screen.getByTestId('nav-backdrop'));
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menuButton());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes after choosing a page and shows that page', () => {
    renderLayout();

    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('link', { name: 'Suppliers' }));

    expect(screen.getByText('Suppliers page')).toBeInTheDocument();
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(sidebar()).toHaveClass('invisible');
  });
});
