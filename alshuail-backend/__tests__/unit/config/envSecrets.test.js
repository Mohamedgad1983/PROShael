import { describe, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const envModuleUrl = pathToFileURL(path.resolve('src/config/env.js')).href;

const loadConfigInIsolatedProcess = (overrides) => {
  const env = { ...process.env, ...overrides };
  for (const key of ['JWT_SECRET', 'CSRF_SECRET']) {
    if (overrides[key] === undefined) {
      delete env[key];
    }
  }

  return spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', `await import(${JSON.stringify(envModuleUrl)})`],
    {
      cwd: os.tmpdir(),
      env,
      encoding: 'utf8'
    }
  );
};

describe('environment secret requirements', () => {
  test.each(['development', 'staging', 'production'])(
    '%s fails fast when JWT_SECRET is missing',
    (nodeEnv) => {
      const result = loadConfigInIsolatedProcess({
        NODE_ENV: nodeEnv,
        JWT_SECRET: undefined,
        CSRF_SECRET: 'explicit-non-test-csrf-secret-1234567890'
      });

      expect(result.status).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain('JWT_SECRET');
    }
  );

  test('test fails fast instead of deriving an implicit secret', () => {
    const result = loadConfigInIsolatedProcess({
      NODE_ENV: 'test',
      JWT_SECRET: undefined,
      CSRF_SECRET: 'explicit-test-only-csrf-secret-1234567890'
    });

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('JWT_SECRET');
  });

  test('a non-test environment rejects an obvious placeholder secret without printing it', () => {
    const insecureSecret = 'your_jwt_secret_here';
    const result = loadConfigInIsolatedProcess({
      NODE_ENV: 'staging',
      JWT_SECRET: insecureSecret,
      CSRF_SECRET: 'explicit-staging-csrf-secret-1234567890'
    });
    const output = `${result.stdout}${result.stderr}`;

    expect(result.status).not.toBe(0);
    expect(output).toContain('JWT_SECRET');
    expect(output).not.toContain(insecureSecret);
  });

  test.each([
    ['test', 'explicit-test-only-jwt-secret-1234567890', 'explicit-test-only-csrf-secret-1234567890'],
    ['staging', 'd7Qe9mF4yT2uR8pL5xN3cV6bK1sW0zAa', 'h2Jm8Qp4Vx6Nk3Rt9Ls5Yw7Bc1Df0Gza']
  ])('%s starts with explicit secrets', (nodeEnv, jwtSecret, csrfSecret) => {
    const result = loadConfigInIsolatedProcess({
      NODE_ENV: nodeEnv,
      JWT_SECRET: jwtSecret,
      CSRF_SECRET: csrfSecret
    });

    expect(result.status).toBe(0);
  });
});
