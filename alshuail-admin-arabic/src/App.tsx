import React,{ Suspense } from 'react';
import { BrowserRouter as Router,Navigate,Route,Routes } from 'react-router-dom';
import './App.css';
import logo from './assets/logo.svg';
import AppleRegistrationForm from './components/Members/AppleRegistrationForm';
import MemberRegistration from './components/Members/MemberRegistration';
import PremiumRegistration from './components/Registration/PremiumRegistration';
import TayseerIntake from './pages/admin/TayseerIntake';
import StyledDashboard from './components/StyledDashboard';
import { AuthProvider } from './contexts/AuthContext';
import { RoleProvider } from './contexts/RoleContext';
import { ThemeProvider } from './contexts/ThemeContext';
import './styles/modern-login.css';
import './styles/theme.css';
import { AdminRoute, NotForMarriageCommitteeChair, RequireAuth } from './utils/RouteGuard';
import { showToast } from './utils/toast';

import { logger } from './utils/logger';

// Lazy-loaded Pages for Code Splitting
// Admin Pages (lazy-loaded)
const InitiativeReport = React.lazy(() => import('./pages/admin/InitiativeReport'));
const PrivacyPolicy = React.lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfUse = React.lazy(() => import('./pages/TermsOfUse'));

// Loading Fallback Component
const PageLoading = () => (
  <div className="flex items-center justify-center h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
    <div className="text-center">
      <div className="inline-flex items-center justify-center w-16 h-16 mb-4 bg-blue-100 rounded-full">
        <div className="w-8 h-8 border-4 border-blue-300 border-t-blue-600 rounded-full animate-spin"></div>
      </div>
      <p className="text-gray-600">جاري التحميل...</p>
    </div>
  </div>
);

// Admin Dashboard Component
const AdminDashboard: React.FC = () => {
  const [formData, setFormData] = React.useState({
    email: '',
    password: ''
  });
  // Check localStorage for existing session
  React.useEffect(() => {
    const savedSession = localStorage.getItem('isLoggedIn');
    const isLogged = savedSession === 'true';

    if (isLogged && window.location.pathname === '/login') {
      window.location.href = '/admin/dashboard';
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Optimized login - instant response
    const API_URL = window.location.hostname === 'localhost' ? 'http://localhost:3001' : 'https://api.alshailfund.com';

    try {
      const response = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: formData.email,
          password: formData.password
        })
      });

      const data = await response.json();

      if (data.success) {
        // Save login state and user data instantly
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
        localStorage.setItem('userEmail', formData.email);

        // Pre-cache dashboard data
        localStorage.setItem('loginTime', Date.now().toString());

        // Navigate to admin dashboard instead of just setting state
        window.location.href = '/admin/dashboard';
      } else {
        showToast({
          message: data.error || 'فشل تسجيل الدخول',
          type: 'error'
        });
      }
    } catch (error) {
      logger.error('Login error:', { error });
      showToast({
        message: 'خطأ في الاتصال بالخادم. يرجى المحاولة مرة أخرى',
        type: 'error'
      });
    }
  };

  // Don't show dashboard here - let routes handle it
  // if (isLoggedIn) {
  //   return <StyledDashboard onLogout={handleLogout} />;
  // }

  return (
    <div className="modern-login-container" dir="rtl">
      {/* Geometric Background Pattern */}
      <div className="modern-bg-pattern"></div>

      {/* Animated Circles Background */}
      <div className="modern-circles">
        <div className="circle circle-1"></div>
        <div className="circle circle-2"></div>
        <div className="circle circle-3"></div>
      </div>

      {/* Main Content */}
      <main className="modern-main-content">
        <div className="modern-login-card">
          {/* Card Header with Gradient */}
          <div className="modern-card-header">
            <div className="modern-logo-wrapper">
              <img
                src={logo}
                alt="Shuail Al-Anzi Fund"
              />
            </div>
            <h1 className="modern-title">صندوق شعيل العنزي</h1>
            <p className="modern-subtitle">Shuail Al-Anzi Fund</p>
            <p className="modern-system-text">S.A.F Management System</p>
          </div>

          {/* Login Form Container */}
          <div className="modern-form-container">
            {/* Welcome Text */}
            <div className="modern-welcome">
              <h2 className="modern-welcome-title">مرحباً بك</h2>
              <p className="modern-welcome-subtitle">سجّل دخولك للوصول إلى لوحة التحكم</p>
            </div>

            <form className="modern-login-form" onSubmit={handleSubmit} dir="rtl">
              <div className="modern-input-group">
                <label htmlFor="email" className="modern-input-label">
                  البريد الإلكتروني
                </label>
                <div className="modern-input-wrapper">
                  <input
                    type="email"
                    id="email"
                    name="email"
                    value={formData.email}
                    onChange={handleChange}
                    placeholder="admin@alshuail.com"
                    className="modern-input-field"
                    required
                    dir="ltr"
                  />
                  <svg className="modern-input-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207" />
                  </svg>
                </div>
              </div>

              <div className="modern-input-group">
                <label htmlFor="password" className="modern-input-label">
                  كلمة المرور
                </label>
                <div className="modern-input-wrapper">
                  <input
                    type="password"
                    id="password"
                    name="password"
                    value={formData.password}
                    onChange={handleChange}
                    placeholder="••••••••"
                    className="modern-input-field"
                    required
                    dir="ltr"
                  />
                  <svg className="modern-input-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                </div>
              </div>

              <button type="submit" className="modern-login-button">
                <span>تسجيل الدخول</span>
                <svg className="modern-button-arrow" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </button>
            </form>

            {/* Footer Links */}
            <div className="modern-footer-links">
              <p className="modern-secure-text">
                <svg className="modern-lock-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
                اتصال آمن ومشفر
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="modern-footer">
        <p>&copy; 2024 نظام الشعيل. جميع الحقوق محفوظة.</p>
      </footer>
    </div>
  );
};

const App: React.FC = () => {
  // Debug current path
  React.useEffect(() => {
    logger.debug('🚀 App rendered, current path:', { pathname: window.location.pathname });
  }, []);

  return (
    <ThemeProvider>
      <AuthProvider>
        <RoleProvider>
          <Router>
            <Suspense fallback={<PageLoading />}>
              <Routes>
              {/* Public legal pages used by the native iOS app and registration forms. */}
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/terms" element={<TermsOfUse />} />

              {/* Member access is native iOS only; web member/PWA routes stay closed. */}
              <Route path="/mobile/*" element={<Navigate to="/login" replace />} />

              {/* Public member registration route */}
              <Route path="/register/:token" element={<MemberRegistration />} />

              {/* Apple-style registration form */}
              <Route path="/apple-register" element={<AppleRegistrationForm />} />

              {/* Premium registration form - New Route */}
              <Route path="/premium-register" element={<PremiumRegistration />} />

              {/* Redirect old /member routes to new /mobile routes */}
              <Route path="/member" element={<Navigate to="/login" replace />} />
              <Route path="/member/*" element={<Navigate to="/login" replace />} />

              {/* Family Tree Route */}
              <Route path="/family-tree" element={<AdminRoute><StyledDashboard onLogout={() => {
                localStorage.clear();
                window.location.href = '/login';
              }} /></AdminRoute>} />

              {/* Admin Dashboard Route */}
              <Route path="/admin/dashboard" element={<AdminRoute><StyledDashboard onLogout={() => {
                // Clear ALL auth-related localStorage items
                localStorage.removeItem('token');
                localStorage.removeItem('auth_token');
                localStorage.removeItem('user');
                localStorage.removeItem('user_data');
                localStorage.removeItem('isLoggedIn');
                localStorage.removeItem('userEmail');
                localStorage.removeItem('userRole');
                localStorage.removeItem('loginTime');
                window.location.href = '/login';
              }} /></AdminRoute>} />

              {/* Initiative Report - Keep separate route for detail page */}
              <Route path="/admin/initiatives/:id/report" element={<AdminRoute><div className="admin-portal admin-standalone"><InitiativeReport /></div></AdminRoute>} />
              {/* Same report under the marriage-support area, the only admin
                  path the marriage committee chair is allowed to open. */}
              <Route path="/admin/marriage-support/initiatives/:id/report" element={<AdminRoute><div className="admin-portal admin-standalone"><InitiativeReport /></div></AdminRoute>} />

              {/* Tayseer staff may hold non-admin primary roles, so keep RequireAuth,
                  but never let the marriage committee chair in. */}
              <Route path="/admin/tayseer" element={<RequireAuth><NotForMarriageCommitteeChair><div className="admin-portal admin-standalone"><TayseerIntake /></div></NotForMarriageCommitteeChair></RequireAuth>} />

              {/* Admin routes - StyledDashboard with sidebar handles all /admin/* routes */}
              {/* This includes: /admin/dashboard, /admin/news, /admin/initiatives, /admin/subscriptions, /admin/diyas, etc. */}
              <Route path="/admin/*" element={<AdminRoute><StyledDashboard onLogout={() => {
                // Clear ALL auth-related localStorage items
                localStorage.removeItem('token');
                localStorage.removeItem('auth_token');
                localStorage.removeItem('user');
                localStorage.removeItem('user_data');
                localStorage.removeItem('isLoggedIn');
                localStorage.removeItem('userEmail');
                localStorage.removeItem('userRole');
                localStorage.removeItem('loginTime');
                window.location.href = '/login';
              }} /></AdminRoute>} />

              {/* Legacy subscription route - redirects to admin */}
              <Route path="/subscriptions" element={<Navigate to="/admin/subscriptions" replace />} />
              <Route path="/login" element={<AdminDashboard />} />

              {/* Default route redirects to login */}
              <Route path="/" element={<Navigate to="/login" replace />} />

              {/* Catch all route - do not redirect mobile routes */}
              <Route path="*" element={<Navigate to="/login" replace />} />
              </Routes>
            </Suspense>
          </Router>
        </RoleProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
