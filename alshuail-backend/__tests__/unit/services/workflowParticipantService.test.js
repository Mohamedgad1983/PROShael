import { describe, expect, jest, test } from '@jest/globals';
import { resolveWorkflowMemberId } from '../../../src/services/workflowParticipantService.js';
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
