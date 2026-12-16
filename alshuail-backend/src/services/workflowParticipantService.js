/** Resolve only explicit account/member links, never names, emails or phones. */
export async function resolveWorkflowMemberId(client, accountOrMemberId) {
  if (!accountOrMemberId) {
    throw Object.assign(new Error('يجب تحديد عضوية رئيس اللجنة قبل إصدار الوثيقة.'), {
      code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED', statusCode: 409,
    });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountOrMemberId)) {
    throw Object.assign(new Error('اختر الموقّع عن اللجنة من قائمة الأعضاء.'), { code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED', statusCode: 409 });
  }
  const { rows } = await client.query(
    `SELECT DISTINCT m.id
       FROM members m
      WHERE (m.id = $1 OR m.user_id = $1
         OR m.id IN (SELECT u.member_id FROM users u WHERE u.id = $1))
        AND m.is_active=true AND m.deleted_at IS NULL AND m.status IS DISTINCT FROM 'suspended'`,
    [accountOrMemberId]
  );
  if (rows.length !== 1) {
    throw Object.assign(new Error('حساب رئيس اللجنة غير مربوط بعضوية محددة. يرجى تحديد عضوية رئيس اللجنة قبل إصدار الوثيقة.'), {
      code: 'MARRIAGE_CHAIR_MEMBER_REQUIRED', statusCode: 409,
    });
  }
  return rows[0].id;
}

/**
 * Map an authenticated actor to the member row that represents him in a
 * workflow assignment.
 *
 * Member tokens already carry members.id. Staff accounts (users table, e.g. a
 * marriage_committee_chair account) carry users.id, while request assignments
 * (committee_chair_id, witness_*_id) store members.id. The staff account is
 * resolved only through its explicit users.member_id / members.user_id link
 * (see resolveWorkflowMemberId). When no unique active link exists the raw id
 * is returned unchanged, so callers keep their existing strict comparison and
 * an unlinked account can never borrow another member's assignment.
 */
export async function resolveActorMemberId(user, { query: run } = {}) {
  const actorId = user?.id;
  if (!actorId || user.role === 'member') {return actorId;}
  const runner = run || (await import('./database.js')).query;
  try {
    return await resolveWorkflowMemberId({ query: runner }, actorId);
  } catch (error) {
    if (error?.code === 'MARRIAGE_CHAIR_MEMBER_REQUIRED') {return actorId;}
    throw error;
  }
}

/** All ids that identify the authenticated actor: linked member id first, then the raw account id. */
export async function resolveActorIdentityIds(user, deps = {}) {
  const actorId = user?.id;
  if (!actorId) {return [];}
  const memberId = await resolveActorMemberId(user, deps);
  return [...new Set([memberId, actorId].filter(Boolean).map(String))];
}
