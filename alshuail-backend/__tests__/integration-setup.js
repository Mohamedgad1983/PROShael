/**
 * Integration Test Setup
 * Loads real database credentials for integration tests
 */

import { jest } from '@jest/globals';
import { config } from 'dotenv';

// Load real .env file for integration tests
config({ path: '.env' });

// Override test environment
process.env.NODE_ENV = 'test';

// Integration suites use explicit test-only authentication secrets.
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = 'test-jwt-secret-key-for-integration-tests-only';
}
if (!process.env.CSRF_SECRET) {
  process.env.CSRF_SECRET = 'test-csrf-secret-key-for-integration-tests-only';
}

// Test config
process.env.PORT = '5555';
process.env.ALLOW_TEST_MEMBER_LOGINS = 'true';
process.env.TEST_MEMBER_PASSWORD = 'test-member-password-for-integration-only';

// Reduce console noise but keep important messages
const originalConsole = { ...console };
global.console = {
  ...console,
  log: jest.fn(),
  debug: jest.fn(),
  // Keep info, warn, and error for integration test debugging
  info: originalConsole.info,
  warn: originalConsole.warn,
  error: originalConsole.error,
};

// Longer timeout for database operations
jest.setTimeout(30000);

// Setup and teardown
beforeAll(async () => {
  console.info('🔌 Integration tests starting with real database...');
});

afterAll(async () => {
  console.info('✅ Integration tests completed');
});

beforeEach(() => {
  jest.clearAllMocks();
});
