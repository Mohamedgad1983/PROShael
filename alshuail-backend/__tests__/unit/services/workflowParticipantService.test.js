import { describe, expect, jest, test } from '@jest/globals';
import {
  resolveActorIdentityIds,
  resolveActorMemberId,
  resolveWorkflowMemberId,
} from '../../../src/services/workflowParticipantService.js';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';

describe('workflow signer identity', () => {
  test('uses the canonical member returned by an explicit account link', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'member-id' }] }) };
    expect(await resolveWorkflowMemberId(client, ACCOUNT_ID)).toBe('member-id');
    expect(client.query.mock.calls[0][1]).toEqual([ACCOUNT_ID]);
  });
  test.each([{ rows: [] }, { rows: [{ id: 'first' }, { id: 'second' }] }])('refuses missing or ambiguous identities', async ({ rows }) => {
    const client = { query: jest.fn().mockResolvedValue({ rows }) };
    await expect(resolveWorkflowMemberId(client, ACCOUNT_ID)).rejects.toMatchObject({
      code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED', statusCode: 409,
    });
    expect(client.query).toHaveBeenCalledTimes(1);
  });
  test('rejects an invalid member identifier before querying PostgreSQL', async () => {
    const client = { query: jest.fn() };
    await expect(resolveWorkflowMemberId(client, 'admin-id')).rejects.toMatchObject({ code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED' });
    expect(client.query).not.toHaveBeenCalled();
  });
  test('requires an assigned account before querying', async () => {
    const client = { query: jest.fn() };
    await expect(resolveWorkflowMemberId(client, null)).rejects.toMatchObject({ code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED' });
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe('authenticated actor member identity', () => {
  const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

  test('member tokens already carry members.id and are never looked up', async () => {
    const query = jest.fn();
    expect(await resolveActorMemberId({ id: MEMBER_ID, role: 'member' }, { query })).toBe(MEMBER_ID);
    expect(query).not.toHaveBeenCalled();
  });

  test('a staff account resolves to its explicitly linked member', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: MEMBER_ID }] });
    const user = { id: ACCOUNT_ID, role: 'marriage_committee_chair' };
    expect(await resolveActorMemberId(user, { query })).toBe(MEMBER_ID);
    expect(await resolveActorIdentityIds(user, { query })).toEqual([MEMBER_ID, ACCOUNT_ID]);
  });

  test('an unlinked staff account keeps its own id (no borrowed identity)', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });
    const user = { id: ACCOUNT_ID, role: 'marriage_committee_chair' };
    expect(await resolveActorMemberId(user, { query })).toBe(ACCOUNT_ID);
    expect(await resolveActorIdentityIds(user, { query })).toEqual([ACCOUNT_ID]);
  });

  test('database failures are not swallowed by the resolver', async () => {
    const query = jest.fn().mockRejectedValue(Object.assign(new Error('down'), { code: 'ECONNREFUSED' }));
    await expect(resolveActorMemberId({ id: ACCOUNT_ID, role: 'super_admin' }, { query })).rejects.toThrow('down');
  });
});
