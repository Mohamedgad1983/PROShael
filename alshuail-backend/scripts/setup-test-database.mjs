import fs from 'node:fs/promises';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertTestDatabaseTarget } from './assert-test-database.mjs';

const { Pool } = pg;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(scriptDir, '../test-schema.sql');

const target = assertTestDatabaseTarget();
const schema = await fs.readFile(schemaPath, 'utf8');
const pool = new Pool(process.env.DATABASE_URL ? {
  connectionString: process.env.DATABASE_URL,
  ssl: false,
} : {
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: false,
});

try {
  await pool.query(schema);
  console.log(`Test schema rebuilt (${target.host}/${target.database}).`);
} finally {
  await pool.end();
}
