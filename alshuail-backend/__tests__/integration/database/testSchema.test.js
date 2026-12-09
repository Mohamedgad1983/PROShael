import { afterAll, describe, expect, test } from '@jest/globals';
import pg from 'pg';

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });

describe('active integration test schema', () => {
  test('contains the current authentication, payment, and expense primitives', async () => {
    const tables = await pool.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [['members', 'users', 'payments', 'expenses']]
    );
    const paymentColumns = await pool.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'payments'
         AND column_name = ANY($1::text[])`,
      [['member_id', 'payer_id', 'beneficiary_id']]
    );

    expect(tables.rows.map((row) => row.table_name).sort()).toEqual([
      'expenses', 'members', 'payments', 'users'
    ]);
    expect(paymentColumns.rows.map((row) => row.column_name).sort()).toEqual([
      'beneficiary_id', 'member_id', 'payer_id'
    ]);

    const authColumns = await pool.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'members'
         AND column_name = ANY($1::text[])`,
      [['password_hash', 'temp_password', 'requires_password_change', 'is_first_login']]
    );
    const rbacFunctions = await pool.query(
      `SELECT routine_name
       FROM information_schema.routines
       WHERE routine_schema = 'public'
         AND routine_name = ANY($1::text[])`,
      [['get_active_roles', 'user_has_permission', 'get_merged_permissions']]
    );

    expect(authColumns.rows.map((row) => row.column_name).sort()).toEqual([
      'is_first_login', 'password_hash', 'requires_password_change', 'temp_password'
    ]);
    expect(rbacFunctions.rows.map((row) => row.routine_name).sort()).toEqual([
      'get_active_roles', 'get_merged_permissions', 'user_has_permission'
    ]);
  });

  afterAll(async () => {
    await pool.end();
  });
});
