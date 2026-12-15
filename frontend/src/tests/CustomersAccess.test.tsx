import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as api from '../services/api';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../services/api';
import * as customersApi from '../services/customers';
import type { UserRole } from '../types/auth';

// Opens the real App at /customers, so the test covers the route guard and the sidebar link
function openCustomersAs(role: UserRole) {
  const user = { id: 1, name: 'Test User', username: 'test', email: 't@example.com', role };
  localStorage.setItem(TOKEN_STORAGE_KEY, 'token');
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  vi.spyOn(api, 'getProfileApi').mockResolvedValue(user); // no real request for the session check
  window.history.pushState({}, '', '/customers');
  render(<App />);
}

describe('Customers access (IMS-17)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(customersApi, 'listCustomers').mockResolvedValue({
      items: [],
      page: 1,
      size: 20,
      total: 0,
    });
  });

  it.each<UserRole>(['Administrator', 'Sales Staff'])(
    '%s sees the menu link and the screen',
    async (role) => {
      openCustomersAs(role);

      expect(await screen.findByRole('heading', { name: 'Customers' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Customers' })).toBeInTheDocument();
    },
  );

  it('Store Staff gets Access Denied, no menu link and no API call', async () => {
    openCustomersAs('Store Staff');

    expect(await screen.findByText(/access denied/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Customers' })).not.toBeInTheDocument();
    expect(customersApi.listCustomers).not.toHaveBeenCalled();
  });
});
