/**
 * Excel member import — SQL column contract.
 *
 * Production's excel_import_batches columns are:
 *   id, batch_name, file_name, import_type, total_rows, successful_rows,
 *   failed_rows, status, error_log, imported_by, created_at, completed_at
 * The controller used to write filename/total_records/successful_imports/
 * failed_imports/error_details, which do not exist, so every import failed.
 */

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const BATCH_COLUMNS = new Set([
  'id', 'batch_name', 'file_name', 'import_type', 'total_rows', 'successful_rows',
  'failed_rows', 'status', 'error_log', 'imported_by', 'created_at', 'completed_at'
]);
const TOKEN_COLUMNS = new Set([
  'id', 'member_id', 'token', 'temp_password', 'expires_at', 'is_used', 'used_at', 'created_at'
]);
const LEGACY_BATCH_COLUMNS = ['filename', 'total_records', 'successful_imports', 'failed_imports', 'error_details'];

const MEMBER_ID = '11111111-1111-4111-8111-111111111111';

const mockQuery = jest.fn();
let mockRows = [];

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

jest.unstable_mockModule('bcryptjs', () => ({
  default: { hash: jest.fn(async () => 'hashed') }
}));

jest.unstable_mockModule('exceljs', () => {
  class Workbook {
    constructor() {
      this.xlsx = { load: jest.fn(async () => {}) };
      const makeRow = (values) => ({
        eachCell: (cb) => values.forEach((v, i) => cb({ value: v }, i + 1))
      });
      const headers = ['الاسم الكامل', 'الهاتف'];
      this.worksheets = [{
        getRow: () => makeRow(headers),
        eachRow: (cb) => {
          cb(makeRow(headers), 1);
          mockRows.forEach((r, i) => cb(makeRow(r), i + 2));
        }
      }];
    }
  }
  return { default: { Workbook } };
});

const { importMembersFromExcel } = await import('../../../src/controllers/memberImportController.js');

const createRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const createReq = () => ({
  user: { id: '22222222-2222-4222-8222-222222222222', role: 'super_admin' },
  file: {
    originalname: 'members.xlsx',
    mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    size: 1024,
    buffer: Buffer.from('synthetic')
  }
});

const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();

function insertColumns(sql, table) {
  const m = normalize(sql).match(new RegExp(`INSERT INTO ${table} \\(([^)]*)\\)`, 'i'));
  return m ? m[1].split(',').map((c) => c.trim()) : null;
}

function updateSetColumns(sql, table) {
  const m = normalize(sql).match(new RegExp(`UPDATE ${table} SET (.*) WHERE`, 'i'));
  return m ? m[1].split(',').map((p) => p.split('=')[0].trim()) : null;
}

function callsFor(table) {
  return mockQuery.mock.calls
    .map(([sql, params]) => ({ sql: normalize(sql), params }))
    .filter(({ sql }) => sql.includes(table));
}

function defaultQueryImpl(sql) {
  const s = normalize(sql);
  if (s.startsWith('INSERT INTO members')) {
    return Promise.resolve({ rows: [{ id: MEMBER_ID, full_name: 'عضو تجريبي' }] });
  }
  return Promise.resolve({ rows: [] });
}

describe('memberImportController — excel_import_batches column names', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(defaultQueryImpl);
    // One valid row and one row without a valid phone.
    mockRows = [
      ['عضو تجريبي', '0500000001'],
      ['عضو تجريبي آخر', 'invalid']
    ];
  });

  test('batch INSERT and completion UPDATE use only production columns', async () => {
    const res = createRes();
    await importMembersFromExcel(createReq(), res);

    expect(res.status).not.toHaveBeenCalledWith(500);

    const batchCalls = callsFor('excel_import_batches');
    const insert = batchCalls.find(({ sql }) => sql.startsWith('INSERT'));
    const update = batchCalls.find(({ sql }) => sql.startsWith('UPDATE'));

    const insertCols = insertColumns(insert.sql, 'excel_import_batches');
    expect(insertCols).toEqual(['id', 'file_name', 'total_rows', 'status']);
    expect(insert.params[1]).toBe('members.xlsx');
    expect(insert.params[2]).toBe(2);

    const updateCols = updateSetColumns(update.sql, 'excel_import_batches');
    expect(updateCols).toEqual(['successful_rows', 'failed_rows', 'status', 'error_log', 'completed_at']);
    expect(update.params.slice(0, 3)).toEqual([1, 1, 'completed_with_errors']);
    expect(JSON.parse(update.params[3])).toHaveLength(1);

    for (const col of [...insertCols, ...updateCols]) {
      expect(BATCH_COLUMNS.has(col)).toBe(true);
    }
    for (const { sql } of batchCalls) {
      for (const legacy of LEGACY_BATCH_COLUMNS) {
        expect(sql).not.toMatch(new RegExp(`\\b${legacy}\\b`));
      }
    }
  });

  test('failure path UPDATE writes error_log, not error_details', async () => {
    mockQuery.mockImplementation((sql, params) => {
      const s = normalize(sql);
      if (s.startsWith('UPDATE excel_import_batches') && s.includes('successful_rows')) {
        return Promise.reject(new Error('synthetic failure'));
      }
      return defaultQueryImpl(sql, params);
    });

    const res = createRes();
    await importMembersFromExcel(createReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    const failUpdate = callsFor('excel_import_batches')
      .filter(({ sql }) => sql.startsWith('UPDATE'))
      .find(({ params }) => params[0] === 'failed');

    const cols = updateSetColumns(failUpdate.sql, 'excel_import_batches');
    expect(cols).toEqual(['status', 'error_log', 'completed_at']);
    cols.forEach((c) => expect(BATCH_COLUMNS.has(c)).toBe(true));
  });

  test('member_registration_tokens INSERT matches the table definition', async () => {
    await importMembersFromExcel(createReq(), createRes());

    const tokenInsert = callsFor('member_registration_tokens')
      .find(({ sql }) => sql.startsWith('INSERT'));
    const cols = insertColumns(tokenInsert.sql, 'member_registration_tokens');
    expect(cols).toEqual(['member_id', 'token', 'temp_password', 'expires_at', 'is_used']);
    cols.forEach((c) => expect(TOKEN_COLUMNS.has(c)).toBe(true));
    expect(tokenInsert.params[0]).toBe(MEMBER_ID);
    expect(tokenInsert.params[4]).toBe(false);
  });
});
