import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, TrendingUp, AlertTriangle, Banknote } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { listProducts } from '../services/products';

// Number of a live card: a count once loaded, null while loading, 'error' if the request failed
type Count = number | null | 'error';

interface Metric {
  title: string;
  value: string;
  icon: LucideIcon;
  color: string;
  to?: string; // live cards link to the matching list
}

// Asks GET /api/products for one row and reads "total": the backend counts the matches for us.
// Active products only (the backend default; Sales Staff always gets active), as BR-10 low stock
// matters only for products that are still sold
async function countProducts(lowStock: boolean): Promise<number> {
  const res = await listProducts({ page: 1, pageSize: 1, lowStock });
  return res.total;
}

const formatCount = (count: Count, unit?: string) => {
  if (count === null) return '...';
  if (count === 'error') return 'Unavailable';
  const n = count.toLocaleString('en-US');
  return unit ? `${n} ${unit}${count === 1 ? '' : 's'}` : n;
};

export function DashboardPage() {
  const [totalProducts, setTotalProducts] = useState<Count>(null);
  const [lowStockCount, setLowStockCount] = useState<Count>(null);

  // Both counts load on their own, so one failing does not hide the other
  useEffect(() => {
    let active = true;
    countProducts(false)
      .then((n) => active && setTotalProducts(n))
      .catch(() => active && setTotalProducts('error'));
    countProducts(true)
      .then((n) => active && setLowStockCount(n))
      .catch(() => active && setLowStockCount('error'));
    return () => {
      active = false;
    };
  }, []);

  const metrics: Metric[] = [
    {
      title: 'Total Products',
      value: formatCount(totalProducts),
      icon: Package,
      color: 'bg-zinc-800 text-zinc-100 shadow-sm',
      to: '/inventory',
    },
    {
      // No sales summary API yet, so this card stays a placeholder
      title: "Today's Sales (Mock)",
      value: 'BDT 4,850.00',
      icon: TrendingUp,
      color: 'bg-zinc-700 text-zinc-100 shadow-sm',
    },
    {
      title: 'Low Stock Alerts',
      value: formatCount(lowStockCount, 'Item'),
      icon: AlertTriangle,
      color: 'bg-amber-600 text-white shadow-sm',
      to: '/inventory?lowStock=1', // opens Inventory with "Low stock only" ticked
    },
    {
      // No sales summary API yet, so this card stays a placeholder
      title: 'Total Revenue (Mock)',
      value: 'BDT 94,320.00',
      icon: Banknote,
      color: 'bg-zinc-950 text-zinc-100 shadow-sm',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Overview Dashboard</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Welcome to the Inventory and Sales Management System.
          </p>
        </div>
      </div>

      {/* Metric cards: products and low stock are live, sales and revenue are still mock */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {metrics.map((m) => {
          const Icon = m.icon;
          const body = (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  {m.title}
                </span>
                <div className={`p-2 rounded-lg ${m.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <p className="text-2xl font-bold text-zinc-900 mt-3" aria-live="polite">
                {m.value}
              </p>
            </>
          );
          const cardClass =
            'block bg-white rounded-xl border border-zinc-200 p-5 shadow-sm hover:shadow-md hover:border-zinc-300 transition-all';
          return m.to ? (
            <Link
              key={m.title}
              to={m.to}
              className={cardClass}
              aria-label={`${m.title}: ${m.value}`}
            >
              {body}
            </Link>
          ) : (
            <div key={m.title} className={cardClass}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
