import { getClient } from './database.js';
import { assessTayseerSubscriptions, defaultTayseerPolicy, quoteTayseerPurchase } from './tayseerPolicy.js';

export const tayseerIntakeEnabled = () => process.env.TAYSEER_INTAKE_ENABLED === 'true';

export const tayseerDeclarations = Object.freeze([
  'أقر بصحة البيانات المدخلة.',
  'أقر بأن البرنامج يتيح الحصول على سلعة وليس مبلغاً نقدياً.',
  'أقر بأن التعامل التجاري يتم مع مؤسسة بروز الريادة.',
  'أوافق على رسوم تقديم الخدمة الموضحة.',
  'أوافق على جدول الأقساط ومواعيد السداد بعد اعتماده.',
  'أتعهد بتقديم سند لأمر ضماناً لالتزاماتي.',
  'أوافق على عقد البيع والشروط المرتبطة به بعد عرضها عليّ.',
]);

export async function loadTayseerPolicy(db) {
  const { rows: [settings] } = await db.query('SELECT policy FROM tayseer_configuration WHERE id = true');
  return { ...defaultTayseerPolicy, ...settings?.policy };
}

export const tayseerNotice = 'تتم إجراءات شراء السلعة وبيعها من خلال مؤسسة بروز الريادة، ويكون التعامل التجاري المتعلق بشراء السلعة وبيعها وسداد قيمتها مع المؤسسة وفق عقد البيع المبرم معها. ولا تعني الموافقة على الطلب صرف مبلغ نقدي للمستفيد، ولا يجوز تحويل الموافقة أو بيعها أو التنازل عنها أو استخدامها لغير الغرض المخصص لها.';

export async function tayseerMemberContext(db, memberId) {
  const { rows: [member] } = await db.query(
    `SELECT id, membership_number, phone, membership_status, is_active, full_name,
      deleted_at
     FROM members WHERE id = $1`, [memberId]
  );
  if (!member || member.deleted_at || member.membership_status !== 'active' || member.is_active !== true) {
    throw intakeError(403, 'يشترط أن تكون العضوية فعالة.');
  }

  const { rows: [eligibility] } = await db.query(
    `SELECT COALESCE(ROUND(SUM(amount) * 100), 0) AS paid
       FROM payments
      WHERE (beneficiary_id = $1 OR (beneficiary_id IS NULL AND payer_id = $1)
         OR (beneficiary_id IS NULL AND payer_id IS NULL AND to_jsonb(payments)->>'member_id' = $1::text))
        AND amount > 0 AND status IN ('approved', 'paid')
        AND LOWER(COALESCE(NULLIF(BTRIM(category), ''), NULLIF(BTRIM(payment_type), ''))) = 'subscription'`,
    [memberId]
  );

  const { rows: [legacy] } = await db.query(
    `SELECT EXISTS (
      SELECT 1 FROM loan_requests
      WHERE member_id = $1 AND status NOT IN ('draft', 'completed', 'rejected', 'cancelled')
      UNION ALL
      SELECT 1 FROM financing_repayment_plans
      WHERE member_id = $1 AND program_type = 'family_financing'
        AND status IN ('scheduled', 'active', 'overdue')
    ) OR EXISTS (
      SELECT 1 FROM tayseer_requests
      WHERE member_id = $1 AND status NOT IN ('completed', 'rejected', 'cancelled')
    ) AS has_open_request`, [memberId]
  );

  const policy = await loadTayseerPolicy(db);
  const paidSubscriptions = Math.max(0, Number(eligibility.paid));
  return {
    member,
    policy,
    paidSubscriptions,
    hasOpenRequest: legacy.has_open_request,
    ...assessTayseerSubscriptions(paidSubscriptions, policy),
  };
}

export async function submitTayseerRequest(memberId, body, uploadedFiles) {
  const db = await getClient();
  try {
    await db.query('BEGIN');
    await db.query('SELECT id FROM members WHERE id = $1 FOR UPDATE', [memberId]);
    const context = await tayseerMemberContext(db, memberId);
    const input = validateApplication(body, uploadedFiles, context.policy);
    if (context.hasOpenRequest) {
      throw intakeError(409, 'يوجد طلب أو تمويل قائم لهذه العضوية.');
    }

    const { member } = context;
    const { rows: [request] } = await db.query(
      `INSERT INTO tayseer_requests (
        member_id, membership_number, phone, applicant_name, national_id, employment,
        goods_type, goods_description, goods_url, member_notes, purchase_amount, service_fee,
        paid_subscriptions, requires_exception, policy_snapshot, declarations
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING id, request_number, status`,
      [memberId, member.membership_number, member.phone, input.name, input.nationalId,
        input.employment, input.goodsType, input.description, input.url, input.notes,
        input.quote.purchaseAmount, input.quote.serviceFee, context.paidSubscriptions,
        context.requiresException, JSON.stringify(context.policy),
        JSON.stringify({ version: 1, statements: tayseerDeclarations, notice: tayseerNotice })]
    );

    for (const file of input.files) {
      await db.query(
        'INSERT INTO tayseer_documents (request_id, kind, content_type, contents) VALUES ($1,$2,$3,$4)',
        [request.id, file.fieldname, file.mimetype, file.buffer]
      );
    }

    await db.query(
      `INSERT INTO tayseer_events (request_id, actor_id, actor_name, to_status)
       VALUES ($1,$2,$3,'submitted')`, [request.id, memberId, member.full_name || input.name]
    );
    await db.query('DELETE FROM tayseer_drafts WHERE member_id = $1', [memberId]);
    await db.query('COMMIT');
    return request;
  } catch (error) {
    await db.query('ROLLBACK');
    if (error.constraint === 'tayseer_one_open_request') {
      throw intakeError(409, 'يوجد طلب أو تمويل قائم لهذه العضوية.');
    }
    throw error;
  } finally {
    db.release();
  }
}

export async function saveTayseerDraft(db, memberId, input) {
  const sizes = {
    name: 200, nationalId: 20, employment: 20, goodsType: 120,
    description: 2000, purchasePrice: 20, url: 2048, notes: 2000,
  };
  const fields = {};
  for (const [key, limit] of Object.entries(sizes)) {
    const value = input[key];
    if (typeof value !== 'string') continue;
    if (value.length > limit) throw intakeError(400, 'البيانات المدخلة تتجاوز الحجم المسموح.');
    fields[key] = value;
  }

  const { rows: [draft] } = await db.query(
    `INSERT INTO tayseer_drafts (member_id, fields)
      SELECT id, $2 FROM members WHERE id = $1 AND membership_status = 'active' AND is_active AND deleted_at IS NULL
      ON CONFLICT (member_id) DO UPDATE SET fields = EXCLUDED.fields, updated_at = now()
      RETURNING fields, updated_at`, [memberId, JSON.stringify(fields)]
  );
  if (!draft) throw intakeError(403, 'يشترط أن تكون العضوية فعالة.');
  return draft;
}

export function validateApplication(body, uploadedFiles, policy = defaultTayseerPolicy) {
  const name = requiredText(body.name, 200, 'أدخل الاسم كما هو في الهوية الوطنية.');
  const nationalId = requiredText(body.nationalId, 20, 'أدخل رقم الهوية الوطنية.');
  if (!/^[0-9٠-٩]{8,20}$/.test(nationalId)) {
    throw intakeError(400, 'رقم الهوية الوطنية غير صالح.');
  }

  const employment = body.employment;
  if (!['employed', 'unemployed'].includes(employment)) {
    throw intakeError(400, 'حدد الحالة الوظيفية.');
  }

  const kinds = ['simah_report', 'bank_statement'];
  if (employment === 'employed') {
    kinds.push('salary_certificate');
  }
  if (Object.keys(uploadedFiles).some((kind) => !kinds.includes(kind))) {
    throw intakeError(400, 'المرفقات لا تتوافق مع الحالة الوظيفية.');
  }
  const files = kinds.map((kind) => uploadedFiles[kind]?.[0]);
  if (files.some((file) => !file || !validFileSignature(file))) {
    throw intakeError(400, 'أرفق جميع المستندات المطلوبة بصيغة PDF أو صورة صالحة.');
  }

  if (body.accepted !== '1') {
    throw intakeError(400, 'يجب الموافقة على الإقرارات قبل إرسال الطلب.');
  }
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(body.purchasePrice ?? '')) {
    throw intakeError(400, 'أدخل قيمة السلعة بالريال حتى منزلتين عشريتين.');
  }

  let quote;
  try {
    quote = quoteTayseerPurchase(Math.round(Number(body.purchasePrice) * 100), policy);
  } catch (error) {
    throw intakeError(400, error.message);
  }

  if (body.acceptedFee !== String(quote.serviceFee)) {
    throw intakeError(409, 'تغيّرت رسوم الخدمة. أعد تحميل الصفحة وراجع الرسوم قبل الموافقة.');
  }

  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (url && (url.length > 2048 || !isTayseerWebUrl(url))) {
    throw intakeError(400, 'أدخل رابطاً صحيحاً للسلعة.');
  }
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 2000) {
    throw intakeError(400, 'الملاحظات تتجاوز الحد المسموح.');
  }

  return {
    name, nationalId, employment, files, quote, url: url || null, notes: notes || null,
    goodsType: requiredText(body.goodsType, 120, 'أدخل نوع السلعة.'),
    description: requiredText(body.description, 2000, 'أدخل وصف السلعة.'),
  };
}

function requiredText(value, max, message) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > max) {
    throw intakeError(400, message);
  }
  return normalized;
}

export function isTayseerWebUrl(url) {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function validFileSignature({ mimetype, buffer }) {
  switch (mimetype) {
    case 'application/pdf': return buffer.subarray(0, 5).toString() === '%PDF-';
    case 'image/jpeg': return buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
    case 'image/png': return buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    case 'image/webp': return buffer.subarray(0, 4).toString() === 'RIFF' &&
      buffer.subarray(8, 12).toString() === 'WEBP';
    default: return false;
  }
}

function intakeError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}
