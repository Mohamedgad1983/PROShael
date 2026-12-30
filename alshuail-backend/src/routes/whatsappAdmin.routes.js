import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
import { getClient, query } from '../services/database.js';
import { WHATSAPP_CAMPAIGN_ROLES, enqueueWhatsApp, validateWhatsAppSettings, whatsappQueueEnabled } from '../services/whatsappQueueService.js';
import * as waslatech from '../services/waslatechService.js';
import * as hrwhats from '../services/hrwhatsService.js';

const router = express.Router();
router.use(authenticateToken, requireRole([...WHATSAPP_CAMPAIGN_ROLES]));
const handle = (fn) => async (req,res) => {
  try { await fn(req,res); }
  catch (error) { res.status(error.statusCode || 503).json({ success:false, message:error.statusCode === 400 ? error.message : 'تعذر تشغيل خدمة رسائل واتساب. تحقق من تهيئة الخدمة.' }); }
};
const invalid = (message) => Object.assign(new Error(message), { statusCode:400 });
// Campaign jobs always use the MARKETING announcement template under HRwhats
// (the worker passes campaign_id), whatever type is chosen here.
const CAMPAIGN_EVENT_TYPES = Object.freeze(['payment_reminder','payment_receipt','event_invitation','diya_update',
  'general_announcement','news_announcement','initiative_announcement']);
// Which provider the worker will use and whether it can send now (never exposes credentials).
async function providerSnapshot() {
  if (hrwhats.isSelected()) { return { name:'hrwhats', state: await hrwhats.getDeliveryState() }; }
  if (waslatech.isSelected()) { return { name:'waslatech', state: { provider:'waslatech', ...(await waslatech.getDeliveryState()) } }; }
  return { name:'ultramsg', state:null };
}
router.get('/', handle(async (_req,res) => {
  const settings = (await query('SELECT * FROM whatsapp_delivery_settings WHERE id=true')).rows[0];
  // A member with no number is shown on its own, not mixed into provider failures.
  const counts = (await query(`SELECT CASE WHEN status='failed' AND failure_reason='no_phone' THEN 'no_phone' ELSE status END AS status,
    COUNT(*)::int AS count FROM whatsapp_delivery_queue GROUP BY 1`)).rows;
  const failureReasons = (await query(`SELECT COALESCE(failure_detail,'') AS detail,COUNT(*)::int AS count
    FROM whatsapp_delivery_queue WHERE status IN ('failed','unknown') AND failure_reason IS DISTINCT FROM 'no_phone'
    GROUP BY 1 ORDER BY 2 DESC LIMIT 8`)).rows;
  const campaigns = (await query(`SELECT campaign_id,MIN(body) AS body,MIN(scheduled_at) AS scheduled_at,
    COUNT(*)::int AS total,COUNT(*) FILTER(WHERE status='accepted')::int AS accepted,
    COUNT(*) FILTER(WHERE status='pending')::int AS pending,
    COUNT(*) FILTER(WHERE status IN ('failed','unknown') AND failure_reason IS DISTINCT FROM 'no_phone')::int AS failed,
    COUNT(*) FILTER(WHERE status='failed' AND failure_reason='no_phone')::int AS no_phone
    FROM whatsapp_delivery_queue WHERE campaign_id IS NOT NULL GROUP BY campaign_id ORDER BY MIN(created_at) DESC LIMIT 20`)).rows;
  const { name: providerName, state: provider } = await providerSnapshot();
  res.json({success:true,data:{settings,counts,failure_reasons:failureReasons,campaigns,provider,provider_name:providerName,worker_enabled:whatsappQueueEnabled()}});
}));
router.get('/members', handle(async (_req,res) => {
  const {rows} = await query("SELECT id,COALESCE(NULLIF(full_name_ar,''),NULLIF(full_name,''),full_name_en,'عضو') AS name FROM members WHERE COALESCE(is_active,true)=true ORDER BY name LIMIT 1000");
  res.json({success:true,data:rows});
}));
router.put('/settings', handle(async (req,res) => {
  const settings = validateWhatsAppSettings(req.body || {});
  await query(`UPDATE whatsapp_delivery_settings SET enabled=$1,capture_enabled=capture_enabled OR $1,batch_size=$2,interval_seconds=$3,updated_at=NOW(),updated_by=$4 WHERE id=true`,
    [settings.enabled,settings.batch_size,settings.interval_seconds,req.user.id]);
  res.json({success:true});
}));
router.post('/campaigns', handle(async (req,res) => {
  const { body, event_type: eventType, member_ids: memberIds, all_members: allMembers, scheduled_at: scheduledAt, request_id: requestId } = req.body || {};
  if (!CAMPAIGN_EVENT_TYPES.includes(eventType)
      || typeof body !== 'string' || !body.trim() || body.length>4096
      || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId || '')
      || (allMembers !== true && (!Array.isArray(memberIds) || memberIds.length === 0 || memberIds.length > 1000
        || memberIds.some(id=>! /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id))))) {
    throw invalid('حدد نص الرسالة ونوعها والمستلمين بشكل صحيح');
  }
  if (scheduledAt && !Number.isFinite(Date.parse(scheduledAt))) { throw invalid('موعد الإرسال غير صالح'); }
  const client = await getClient();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[requestId]);
    const existing = await client.query('SELECT campaign_id,COUNT(*)::int AS count FROM whatsapp_delivery_queue WHERE campaign_id=$1 GROUP BY campaign_id',[requestId]);
    if (existing.rows[0]) {
      await client.query('COMMIT');
      return res.json({success:true,data:existing.rows[0]});
    }
    const members = await client.query(`SELECT id FROM members WHERE COALESCE(is_active,true)=true
      AND ($1::boolean OR id=ANY($2::uuid[]))`,[allMembers===true, allMembers===true ? [] : memberIds]);
    if (!members.rows.length) { throw invalid('لا يوجد أعضاء نشطون ضمن الاختيار'); }
    for (const member of members.rows) {
      await enqueueWhatsApp({memberId:member.id,body,eventType,campaignId:requestId,
        idempotencyKey:`campaign:${requestId}:${member.id}`,scheduledAt:scheduledAt || null,createdBy:req.user.id},client.query.bind(client));
    }
    await client.query('COMMIT');
    res.status(201).json({success:true,data:{campaign_id:requestId,count:members.rows.length}});
  } catch(error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}));
router.post('/campaigns/:id/cancel', handle(async (req,res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(req.params.id)) { throw invalid('معرّف الحملة غير صالح'); }
  const result = await query("UPDATE whatsapp_delivery_queue SET status='cancelled',completed_at=NOW() WHERE campaign_id=$1 AND status='pending'",[req.params.id]);
  res.json({success:true,data:{cancelled:result.rowCount}});
}));
export default router;
