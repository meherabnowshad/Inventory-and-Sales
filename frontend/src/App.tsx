import { CategoriesPage } from './pages/CategoriesPage';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { MainLayout } from './components/layout/MainLayout';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { StockListPage } from './pages/StockListPage';
import { SalesPage } from './pages/SalesPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { NoAccessPage } from './pages/NoAccessPage';
import { StaffPage } from './pages/StaffPage';
import { NewProductPage } from './pages/NewProductPage';
import { EditProductPage } from './pages/EditProductPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { CustomersPage } from './pages/CustomersPage';
import { PurchaseOrderPage } from './pages/PurchaseOrderPage';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public Authentication Route */}
          <Route path="/login" element={<LoginPage />} />

          {/* Core Authenticated Routes (Protected by Auth & RBAC) */}
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<MainLayout />}>
              {/* Administrator Only: Dashboard (FR-AUTH-07) */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator']} />}>
                <Route index element={<DashboardPage />} />
                <Route path="staff" element={<StaffPage />} />
              </Route>

              {/* All Roles: Inventory & Stock list (Admin, Sales Staff, Store Staff) */}
              <Route
                element={
                  <ProtectedRoute allowedRoles={['Administrator', 'Sales Staff', 'Store Staff']} />
                }
              >
                <Route path="inventory" element={<InventoryPage />} />
                <Route path="stock" element={<StockListPage />} />
              </Route>

              {/* Product creation is limited to roles allowed to write products */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Store Staff']} />}>
                <Route path="products/new" element={<NewProductPage />} />
                <Route path="products/:id/edit" element={<EditProductPage />} />
              </Route>

              {/* All Roles: Categories (read-only list for everyone; write buttons come in 09.2/09.3) */}
              <Route
                element={
                  <ProtectedRoute allowedRoles={['Administrator', 'Sales Staff', 'Store Staff']} />
                }
              >
                <Route path="categories" element={<CategoriesPage />} />
              </Route>

              {/* IMS-15: suppliers for the roles that purchase (Administrator, Store Staff), as in the IMS-14 API */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Store Staff']} />}>
                <Route path="suppliers" element={<SuppliersPage />} />
              </Route>

              {/* IMS-20: purchase orders for the roles that purchase (Administrator, Store Staff), as in the IMS-19 API.
                  No list page until IMS-23, so "new" comes first and an order opens at /purchase-orders/:id */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Store Staff']} />}>
                <Route path="purchase-orders/new" element={<PurchaseOrderPage />} />
                <Route path="purchase-orders/:id" element={<PurchaseOrderPage />} />
              </Route>

              {/* IMS-17: customers for Administrator and Sales Staff, as in the IMS-16 API */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Sales Staff']} />}>
                <Route path="customers" element={<CustomersPage />} />
              </Route>

              {/* Administrator & Sales Staff: Sales */}
              <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Sales Staff']} />}>
                <Route path="sales" element={<SalesPage />} />
              </Route>

              {/* Standalone No-Access Page */}
              <Route path="no-access" element={<NoAccessPage />} />

              {/* Catch-all 404 Route */}
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Route>

          {/* Root fallback */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
