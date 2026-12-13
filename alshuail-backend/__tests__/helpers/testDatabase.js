/**
 * Test Database Utilities
 * Provides helpers for integration tests with an isolated PostgreSQL database.
 */

import jwt from 'jsonwebtoken';
import pg from 'pg';

const { Pool } = pg;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET must be explicitly configured for integration tests');
}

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

const TEST_TABLES = new Set(['members', 'users', 'payments', 'subscriptions']);
const safeIdentifier = (value) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) {
    throw new Error(`Unsafe test database identifier: ${value}`);
  }
  return `"${value}"`;
};

const insertRow = async (table, row) => {
  if (!TEST_TABLES.has(table)) {
    throw new Error(`Unsupported test table: ${table}`);
  }
  const columns = Object.keys(row);
  const values = Object.values(row);
  const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');
  const sql = `INSERT INTO ${safeIdentifier(table)} (${columns.map(safeIdentifier).join(', ')})
               VALUES (${placeholders}) RETURNING *`;
  const result = await pool.query(sql, values);
  return result.rows[0];
};

/**
 * Test data storage - tracks created test data for cleanup
 */
export const testDataTracker = {
  members: [],
  users: [],
  payments: [],
  subscriptions: [],

  reset() {
    this.members = [];
    this.users = [];
    this.payments = [];
    this.subscriptions = [];
  }
};

/**
 * Generate JWT token for testing
 */
export const generateToken = (payload, expiresIn = '1h') => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
};

/**
 * Create tokens for different roles
 */
export const tokenFactory = {
  superAdmin: (userId = 'test-super-admin-id') => generateToken({
    id: userId,
    role: 'super_admin',
    email: 'superadmin@test.alshuail.com'
  }),

  financialManager: (userId = 'test-fm-id') => generateToken({
    id: userId,
    role: 'financial_manager',
    email: 'fm@test.alshuail.com'
  }),

  admin: (userId = 'test-admin-id') => generateToken({
    id: userId,
    role: 'admin',
    email: 'admin@test.alshuail.com'
  }),

  familyHead: (userId = 'test-fh-id') => generateToken({
    id: userId,
    role: 'family_head',
    phone: '+966501234567'
  }),

  member: (userId = 'test-member-id', phone = '+966501234567') => generateToken({
    id: userId,
    role: 'member',
    phone
  }),

  expired: (userId = 'test-expired-id') => jwt.sign({
    id: userId,
    role: 'member'
  }, JWT_SECRET, { expiresIn: '-1h' }) // Already expired
};

/**
 * Test data factories - create consistent test data
 */
export const dataFactory = {
  member: (overrides = {}) => ({
    full_name: `Test Member ${Date.now()}`,
    phone: `+9665${Math.floor(10000000 + Math.random() * 90000000)}`,
    email: `test${Date.now()}@test.alshuail.com`,
    national_id: `${Math.floor(1000000000 + Math.random() * 9000000000)}`,
    gender: 'male',
    nationality: 'Saudi',
    city: 'Riyadh',
    membership_status: 'active',
    membership_type: 'regular',
    ...overrides
  }),

  payment: (memberId, overrides = {}) => ({
    member_id: memberId,
    amount: 50,
    payment_type: 'subscription',
    payment_method: 'cash',
    status: 'completed',
    hijri_year: 1446,
    hijri_month: 1,
    payment_date: new Date().toISOString(),
    ...overrides
  }),

  subscription: (memberId, overrides = {}) => ({
    member_id: memberId,
    plan_type: 'monthly',
    amount: 50,
    status: 'active',
    start_date: new Date().toISOString(),
    ...overrides
  })
};

/**
 * Database operations for tests
 */
export const dbOps = {
  /**
   * Create a test member in the database
   */
  async createMember(data = {}) {
    const memberData = dataFactory.member(data);
    const member = await insertRow('members', memberData);

    testDataTracker.members.push(member.id);
    return member;
  },

  /**
   * Create a test payment in the database
   */
  async createPayment(memberId, data = {}) {
    const paymentData = dataFactory.payment(memberId, data);
    const payment = await insertRow('payments', paymentData);

    testDataTracker.payments.push(payment.id);
    return payment;
  },

  /**
   * Get an existing member from database (for read-only tests)
   */
  async getExistingMember() {
    const result = await pool.query('SELECT * FROM members ORDER BY created_at NULLS LAST LIMIT 1');
    return result.rows[0] || null;
  },

  /**
   * Get an existing super admin user
   */
  async getExistingSuperAdmin() {
    const result = await pool.query(
      "SELECT * FROM users WHERE role = 'super_admin' ORDER BY created_at NULLS LAST LIMIT 1"
    );
    return result.rows[0] || null;
  },

  async getExistingSubscription() {
    const result = await pool.query('SELECT * FROM subscriptions ORDER BY created_at NULLS LAST LIMIT 1');
    return result.rows[0] || null;
  },

  async getExistingPayment() {
    const result = await pool.query('SELECT * FROM payments ORDER BY created_at NULLS LAST LIMIT 1');
    return result.rows[0] || null;
  },
  /**
   * Get member count
   */
  async getMemberCount() {
    const result = await pool.query('SELECT COUNT(*)::integer AS count FROM members');
    return result.rows[0]?.count || 0;
  },

  /**
   * Clean up all test data created during tests
   */
  async cleanup() {
    const errors = [];

    for (const [table, ids] of [
      ['payments', testDataTracker.payments],
      ['subscriptions', testDataTracker.subscriptions],
      ['members', testDataTracker.members],
      ['users', testDataTracker.users],
    ]) {
      if (ids.length === 0) {
        continue;
      }
      try {
        await pool.query(
          `DELETE FROM ${safeIdentifier(table)} WHERE id::text = ANY($1::text[])`,
          [ids.map(String)]
        );
      } catch (error) {
        errors.push({ table, error });
      }
    }

    // Reset tracker
    testDataTracker.reset();

    if (errors.length > 0) {
      console.error('Cleanup errors:', errors);
    }

    return errors.length === 0;
  }
};

/**
 * Test database connection
 */
export const testConnection = async () => {
  try {
    await pool.query('SELECT 1 FROM members LIMIT 1');
    return true;
  } catch (err) {
    console.error('Database connection error:', err);
    return false;
  }
};

/**
 * Setup and teardown helpers for test suites
 */
export const testSetup = {
  /**
   * Run before all tests in a suite
   */
  async beforeAll() {
    const connected = await testConnection();
    if (!connected) {
      console.warn('⚠️ Database not connected - some tests may fail');
    }
    return connected;
  },

  /**
   * Run after all tests in a suite
   */
  async afterAll() {
    await dbOps.cleanup();
  },

  /**
   * Run before each test
   */
  async beforeEach() {
    // Reset any per-test state if needed
  },

  /**
   * Run after each test
   */
  async afterEach() {
    // Cleanup per-test data if needed
  }
};

export default {
  testDataTracker,
  generateToken,
  tokenFactory,
  dataFactory,
  dbOps,
  testConnection,
  testSetup
};
