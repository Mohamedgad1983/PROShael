/**
 * Authentication Helper Utilities
 * Handles token refresh and session management
 */
/**
 * Check if token is expired
 */
export const isTokenExpired = (token) => {
  if (!token) return true;

  try {
    // Parse JWT token
    const payload = JSON.parse(atob(token.split('.')[1]));
    const expirationTime = payload.exp * 1000; // Convert to milliseconds
    return Date.now() >= expirationTime;
  } catch (error) {
    return true;
  }
};

/**
 * Get valid token or redirect to login
 */
export const getValidToken = () => {
  const token = localStorage.getItem('token');

  if (!token || isTokenExpired(token)) {
    // Clear invalid token
    localStorage.removeItem('token');
    localStorage.removeItem('user');

    // Redirect to appropriate login page
    const currentPath = window.location.pathname;
    if (currentPath.startsWith('/mobile/')) {
      window.location.href = '/mobile/login';
    } else {
      window.location.href = '/login';
    }
    return null;
  }

  return token;
};

/**
 * Refresh token if needed
 */
export const refreshTokenIfNeeded = async () => {
  const token = localStorage.getItem('token');
  return Boolean(token && !isTokenExpired(token));
};

/**
 * Make authenticated API request with auto-retry
 */
export const authenticatedFetch = async (url, options = {}) => {
  // First attempt
  let token = getValidToken();
  if (!token) return null;

  const response = await fetch(url, {
    ...options,
    headers: {
      ...options.headers,
      'Authorization': `Bearer ${token}`,
    },
  });

  // Expired/revoked sessions require a fresh login; tokens are never revived.
  if (response.status === 401) {
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    window.location.href = '/login';
    return null;
  }

  return response;
};

const authHelperExports = {
  isTokenExpired,
  getValidToken,
  refreshTokenIfNeeded,
  authenticatedFetch
};

export default authHelperExports;
