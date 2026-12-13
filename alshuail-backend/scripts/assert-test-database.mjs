import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

dotenv.config();

export const assertTestDatabaseTarget = (env = process.env) => {
  let host = env.DB_HOST || 'localhost';
  let database = env.DB_NAME || env.PGDATABASE || '';

  if (env.DATABASE_URL) {
    let parsed;
    try {
      parsed = new URL(env.DATABASE_URL);
    } catch {
      throw new Error('DATABASE_URL is not a valid PostgreSQL URL.');
    }
    host = parsed.hostname;
    database = parsed.pathname.replace(/^\//, '');
  }

  const normalizedHost = String(host).trim().toLowerCase();
  const isLoopback = normalizedHost === 'localhost'
    || normalizedHost === '127.0.0.1'
    || normalizedHost === '::1';
  const isTestDatabase = /(^|[_-])(test|testing|integration|e2e|ci)([_-]|$)/i.test(database);

  if (!isLoopback) {
    throw new Error('the configured database host is not local. Supply an isolated local test database.');
  }

  if (!isTestDatabase) {
    throw new Error('the configured database name is not clearly marked as a test database.');
  }

  return { host: normalizedHost, database };
};

const isDirectExecution = process.argv[1] && (
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
);

if (isDirectExecution) {
  try {
    const target = assertTestDatabaseTarget();
    console.log(`Test database safety check passed (${target.host}/${target.database}).`);
  } catch (error) {
    console.error(`Refusing to run database-backed tests: ${error.message}`);
    process.exitCode = 1;
  }
}
