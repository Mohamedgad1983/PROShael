import { afterEach, describe, expect, test } from '@jest/globals';
import { spawn } from 'node:child_process';
import net from 'node:net';

const children = new Set();

const reservePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve(address.port);
      }
    });
  });
});

const waitForHealth = async (url, child, output, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited before health check.\n${output()}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) {
        return response.json();
      }
      lastError = new Error(`Health endpoint returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Health endpoint did not become ready: ${lastError?.message}\n${output()}`);
};

afterEach(async () => {
  await Promise.all([...children].map((child) => new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    child.once('exit', resolve);
    child.kill('SIGTERM');
  })));
  children.clear();
});

describe('direct server startup', () => {
  test('starts an HTTP listener and answers /api/health under NODE_ENV=test', async () => {
    const port = await reservePort();
    let stdout = '';
    let stderr = '';
    const child = spawn(process.execPath, ['server.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(port),
        DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/proshael_startup_test',
        DB_HOST: '127.0.0.1',
        DB_PORT: '1',
        DB_NAME: 'proshael_startup_test',
        DB_USER: 'test',
        DB_PASSWORD: 'test',
        DB_CHECK_TIMEOUT_MS: '50',
        JWT_SECRET: 'explicit-test-only-jwt-secret-for-server-startup',
        CSRF_SECRET: 'explicit-test-only-csrf-secret-for-server-startup',
        ALLOW_TEST_MEMBER_LOGINS: 'false'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    children.add(child);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    const health = await waitForHealth(
      `http://127.0.0.1:${port}/api/health`,
      child,
      () => `${stdout}\n${stderr}`
    );

    expect(health.service).toBe('Al-Shuail Backend API');
    expect(['healthy', 'degraded']).toContain(health.status);
    expect(health.checks.jwt).toBe(true);
  }, 15000);
});
