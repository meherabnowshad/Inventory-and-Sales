import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DashboardPage } from '../pages/DashboardPage';
import * as products from '../services/products';
import type { ProductListParams } from '../services/products';

const renderPage = () =>
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );

// Answers listProducts with a total of 1280 products, 7 of them low on stock
function mockCounts() {
  return vi
    .spyOn(products, 'listProducts')
    .mockImplementation(async (params: ProductListParams) => ({
      items: [],
      page: 1,
      pageSize: 1,
      total: params.lowStock ? 7 : 1280,
    }));
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the live product and low-stock counts from the products API', async () => {
    const list = mockCounts();
    renderPage();

    expect(screen.getByText(/Overview Dashboard/i)).toBeInTheDocument();
    expect(await screen.findByText('1,280')).toBeInTheDocument();
    expect(await screen.findByText('7 Items')).toBeInTheDocument();
    expect(screen.getByText('Total Products')).toBeInTheDocument();
    expect(screen.getByText('Low Stock Alerts')).toBeInTheDocument();
    // Only one row is asked for: the page reads "total"
    expect(list).toHaveBeenCalledWith({ page: 1, pageSize: 1, lowStock: false });
    expect(list).toHaveBeenCalledWith({ page: 1, pageSize: 1, lowStock: true });
  });

  it('keeps sales and revenue labelled as mock until a sales summary API exists', async () => {
    mockCounts();
    renderPage();

    expect(screen.getByText(/Today's Sales \(Mock\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Total Revenue \(Mock\)/i)).toBeInTheDocument();
    await screen.findByText('1,280');
  });

  it('uses the singular for one low-stock item', async () => {
    vi.spyOn(products, 'listProducts').mockImplementation(async (params: ProductListParams) => ({
      items: [],
      page: 1,
      pageSize: 1,
      total: params.lowStock ? 1 : 5,
    }));
    renderPage();

    expect(await screen.findByText('1 Item')).toBeInTheDocument();
  });

  it('shows "Unavailable" on a card whose request fails, without hiding the other', async () => {
    vi.spyOn(products, 'listProducts').mockImplementation(async (params: ProductListParams) => {
      if (params.lowStock) throw new Error('network down');
      return { items: [], page: 1, pageSize: 1, total: 42 };
    });
    renderPage();

    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
  });

  it('links the live cards to the inventory list', async () => {
    mockCounts();
    renderPage();

    const card = await screen.findByRole('link', { name: 'Low Stock Alerts: 7 Items' });
    expect(card).toHaveAttribute('href', '/inventory?lowStock=1');
    expect(screen.getByRole('link', { name: 'Total Products: 1,280' })).toHaveAttribute(
      'href',
      '/inventory',
    );
  });
});
