import baseConfig from './jest.config.js';

export default {
  ...baseConfig,
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup.js'],
  testMatch: [
    '<rootDir>/__tests__/security/**/*.test.js'
  ],
  testPathIgnorePatterns: [
    '/node_modules/',
    '/__tests__/__mocks__/',
    '/__tests__/setup.js',
    '/__tests__/security/run-security-tests.js'
  ],
  testTimeout: 30000
};
