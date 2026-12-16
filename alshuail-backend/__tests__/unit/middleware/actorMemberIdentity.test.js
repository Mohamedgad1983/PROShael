import { describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { attachActorMemberIdentity } = await import('../../../src/middleware/actorMemberIdentity.js');

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

async function run(middleware, user) {
  const req = { user };
  const next = jest.fn();
  await middleware(req, {}, next);
  expect(next).toHaveBeenCalledWith();
  return req;
}

describe('attachActorMemberIdentity', () => {
  test('attaches the linked member without touching req.user by default', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: MEMBER_ID }] });
    const req = await run(attachActorMemberIdentity({}, { query }), { id: ACCOUNT_ID, role: 'marriage_committee_chair' });
    expect(req.actorMemberId).toBe(MEMBER_ID);
    expect(req.actorIdentityIds).toEqual([MEMBER_ID, ACCOUNT_ID]);
    expect(req.user.id).toBe(ACCOUNT_ID);
  });

  test('replaceUserId swaps in the member id and keeps the account id', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: MEMBER_ID }] });
    const req = await run(
      attachActorMemberIdentity({ replaceUserId: true }, { query }),
      { id: ACCOUNT_ID, role: 'marriage_committee_chair' }
    );
    expect(req.user).toEqual(expect.objectContaining({ id: MEMBER_ID, account_id: ACCOUNT_ID }));
  });

  test('falls back to the account id when the lookup fails', async () => {
    const query = jest.fn().mockRejectedValue(new Error('db down'));
    const req = await run(
      attachActorMemberIdentity({ replaceUserId: true }, { query }),
      { id: ACCOUNT_ID, role: 'super_admin' }
    );
    expect(req.actorIdentityIds).toEqual([ACCOUNT_ID]);
    expect(req.user.id).toBe(ACCOUNT_ID);
    expect(req.user.account_id).toBeUndefined();
  });
});
