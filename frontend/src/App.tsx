import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { RequireAuth, RequireRole } from './components/RequireAuth';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AuditPage } from './pages/AuditPage';
import { BookingsPage } from './pages/BookingsPage';
import { BranchesAdminPage } from './pages/BranchesAdminPage';
import { DayViewPage } from './pages/DayViewPage';
import { HomePage } from './pages/HomePage';
import { MenuAdminPage } from './pages/MenuAdminPage';
import { WaitlistPage } from './pages/WaitlistPage';
import { LoginPage } from './pages/LoginPage';
import { PaymentResultPage } from './pages/PaymentResultPage';
import { ProfilePage } from './pages/ProfilePage';
import { PromosEventsPage } from './pages/PromosEventsPage';
import { RefundsPage } from './pages/RefundsPage';
import { RegisterPage } from './pages/RegisterPage';
import { TablesAdminPage } from './pages/TablesAdminPage';
import { UsersAdminPage } from './pages/UsersAdminPage';

function NotFoundPage() {
  return (
    <section className="container page">
      <div className="card empty-state">
        <span className="eyebrow">404</span>
        <h1 className="page-title">This page isn&apos;t on the menu</h1>
        <p className="muted">
          The page you were looking for doesn&apos;t exist or has moved.
        </p>
        <Link to="/" className="btn btn--primary">
          Back to reservations
        </Link>
      </div>
    </section>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/payment/result" element={<PaymentResultPage />} />
            <Route
              path="/bookings"
              element={
                <RequireAuth>
                  <BookingsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/profile"
              element={
                <RequireAuth>
                  <ProfilePage />
                </RequireAuth>
              }
            />
            <Route
              path="/waitlist"
              element={
                <RequireAuth>
                  <WaitlistPage />
                </RequireAuth>
              }
            />
            <Route
              path="/day"
              element={
                <RequireRole roles={['STAFF', 'ADMIN']}>
                  <DayViewPage />
                </RequireRole>
              }
            />
            <Route
              path="/analytics"
              element={
                <RequireRole roles={['STAFF', 'ADMIN']}>
                  <AnalyticsPage />
                </RequireRole>
              }
            />
            <Route
              path="/refunds"
              element={
                <RequireRole roles={['STAFF', 'ADMIN']}>
                  <RefundsPage />
                </RequireRole>
              }
            />
            <Route
              path="/audit"
              element={
                <RequireRole roles={['STAFF', 'ADMIN']}>
                  <AuditPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/tables"
              element={
                <RequireRole roles={['ADMIN']}>
                  <TablesAdminPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/menu"
              element={
                <RequireRole roles={['ADMIN']}>
                  <MenuAdminPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/branches"
              element={
                <RequireRole roles={['ADMIN']}>
                  <BranchesAdminPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/promotions"
              element={
                <RequireRole roles={['ADMIN']}>
                  <PromosEventsPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/users"
              element={
                <RequireRole roles={['ADMIN']}>
                  <UsersAdminPage />
                </RequireRole>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
