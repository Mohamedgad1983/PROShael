import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [memberId, relatedId] = process.argv.slice(2);
if (!memberId || !relatedId) {
  throw new Error('Usage: check-notification-persistence.mjs <member-id> <related-id>');
}

const backendRoot = process.env.MARRIAGE_BACKEND_ROOT || process.cwd();
const databaseModule = await import(
  pathToFileURL(path.join(backendRoot, 'src/services/database.js')).href
);
const client = await databaseModule.getClient();

try {
  await client.query('BEGIN');
  const { rows: userRows } = await client.query(
    `SELECT id
       FROM users
      WHERE id = $1 OR member_id = $1
      ORDER BY CASE WHEN member_id = $1 THEN 0 ELSE 1 END
      LIMIT 1`,
    [memberId]
  );
  const linkedUserId = userRows[0]?.id || null;

  const { rows } = await client.query(
    `INSERT INTO notifications (
       member_id, user_id, title, title_ar, message, message_ar,
       type, notification_type, priority, is_read, read,
       related_id, related_type, action_url, metadata,
       status, sent_at, created_at
     ) VALUES (
       $1, $2, $3, $3, $4, $4,
       $5, $6, $7, false, false,
       $8, $9, $10, $11::jsonb,
       'sent', NOW(), NOW()
     )
     RETURNING id`,
    [
      memberId,
      linkedUserId,
      'اختبار سلامة تخزين الإشعار',
      'يتم التراجع عن هذا السجل تلقائياً.',
      'marriage_support_signature_reminder',
      'marriage_support_signature_reminder',
      'high',
      relatedId,
      'marriage_support',
      '/requests',
      JSON.stringify({ diagnostic: true }),
    ]
  );

  await client.query(
    `INSERT INTO notification_logs (
       member_id, title, body, data, status,
       success_count, failure_count, sent_at, error_message, created_at
     ) VALUES ($1, $2, $3, $4::jsonb, $5,
               CASE WHEN $6 = 'sent' THEN 1 ELSE 0 END,
               CASE WHEN $7 = 'failed' THEN 1 ELSE 0 END,
               CASE WHEN $8 = 'sent' THEN NOW() ELSE NULL END,
               $9, NOW())`,
    [
      memberId,
      'اختبار سلامة سجل التسليم',
      'يتم التراجع عن هذا السجل تلقائياً.',
      JSON.stringify({ diagnostic: true, channel: 'in_app' }),
      'sent',
      'sent',
      'sent',
      'sent',
      null,
    ]
  );

  await client.query('ROLLBACK');
  process.stdout.write(JSON.stringify({
    ok: true,
    linked_user: Boolean(linkedUserId),
    notification_inserted_then_rolled_back: Boolean(rows[0]?.id),
    delivery_log_inserted_then_rolled_back: true,
  }));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  process.stdout.write(JSON.stringify({ ok: false, code: error.code || null, message: error.message }));
  process.exitCode = 1;
} finally {
  client.release();
}
