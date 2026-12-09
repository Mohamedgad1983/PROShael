// CRITICAL: Force-include Access Control component
// This import MUST stay at the top to prevent tree-shaking
// DO NOT REMOVE - Required for production builds
import './force-include-access-control';

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './styles/admin-portal.css';
import reportWebVitals from './reportWebVitals';
import { initPerformanceMonitoring } from './utils/performance';

import { logger } from './utils/logger';

// Initialize performance monitoring
initPerformanceMonitoring();

// The web surface is admin-only. Remove every legacy PWA registration and
// cache so no stale member application or service worker remains active.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(function(registrations) {
    for(let registration of registrations) {
      registration.unregister();
      logger.debug('🗑️ Service worker unregistered to clear cache');
    }
  });
}
if ('caches' in window) {
  caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))));
}

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Report web vitals for performance tracking
reportWebVitals((metric) => {
  // Log to console in development
  if (process.env.NODE_ENV === 'development') {
    logger.debug('Web Vitals:', { metric: metric.name, value: metric.value });
  }

  // You can also send to analytics here
  // Example: sendToAnalytics(metric);
});
