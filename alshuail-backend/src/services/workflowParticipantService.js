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
