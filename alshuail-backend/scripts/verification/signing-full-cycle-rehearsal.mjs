import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

// This harness exercises real SQL, routes, hashing, OTP verification and PDFs.
// Only OTP delivery is replaced. External networking is blocked before imports.
const database = new URL(process.env.DATABASE_URL || 'postgresql://127.0.0.1:55447/codex_workflow_cycle_20261002');
assert.equal(database.hostname, '127.0.0.1');
assert.match(database.pathname, /^\/codex_workflow_cycle_\d+$/);
const output = path.resolve(process.env.CYCLE_OUTPUT_DIR || '../tmp/signing-cycle-20261002');
await mkdir(output, { recursive: true });
process.chdir(output); // Never load repository/production .env credentials.
Object.assign(process.env, {
  DATABASE_URL: database.href, NODE_ENV: 'test',
  JWT_SECRET: 'isolated-cycle-authentication-test-secret-only',
  CSRF_SECRET: 'isolated-cycle-csrf-test-secret-only',
  LEGAL_DOCUMENTS_ENABLED: 'true', FINANCING_REPAYMENT_ENABLED: 'true',
  FINANCING_REMINDERS_ENABLED: 'false', UPLOAD_DIR: path.join(output, 'uploads'),
  WHATSAPP_QUEUE_ENABLED: 'true', OTP_DELIVERY_CHANNEL: 'whatsapp',
});
const guardRequest = original => function (...args) {
  const target = typeof args[0] === 'string' || args[0] instanceof URL ? new URL(args[0]) : args[0];
  assert(['127.0.0.1', 'localhost', '::1'].includes(target.hostname || target.host), 'External HTTP is disabled');
  return original.apply(this, args);
};
http.request = guardRequest(http.request);
https.request = () => { throw new Error('External HTTPS is disabled'); };
globalThis.fetch = async () => { throw new Error('External fetch is disabled'); };

const { query, pool } = await import('../../src/services/database.js');
const express = (await import('express')).default;
const request = (await import('supertest')).default;
const jwt = (await import('jsonwebtoken')).default;
const { authenticateToken } = await import('../../src/middleware/auth.js');
const { memberRouter, adminRouter } = await import('../../src/routes/marriageSupport.js');
const { memberRouter: loanMemberRouter } = await import('../../src/routes/loans.js');
const { default: initiativesRouter } = await import('../../src/routes/initiatives.js');
const { default: initiativesAdminRouter } = await import('../../src/routes/initiativesEnhanced.js');
const { createLegalDocumentHandlers } = await import('../../src/controllers/legalDocumentController.js');
const { resolveLegalDocumentSubject } = await import('../../src/services/legalDocumentSubjectService.js');
const legal = await import('../../src/services/legalDocumentService.js');
const marriage = await import('../../src/services/marriageSupportService.js');
const { WORKFLOW_LEGAL_TEMPLATES } = await import('../../src/services/workflowLegalTemplates.js');

const ids = { beneficiary: randomUUID(), witness_1: randomUUID(), witness_2: randomUUID(), committee_chair: randomUUID(), outsider: randomUUID(), admin: randomUUID() };
const codes = new Map();
let failedFinalizationOnce = false;
const handlers = createLegalDocumentHandlers({
  // Provider transport/readiness only. Real challenge persistence, rate limits,
  // bcrypt verification, acceptance triggers and workflow synchronization run.
  readOtpReadiness: () => ({ ready: true }), providerReady: () => true,
  deliverOtp: async input => {
    codes.set(input.phoneE164, input.code);
    return { success: true, messageId: `local-${randomUUID()}`, status: 'accepted' };
  },
  finalizeDocument: async args => {
    if (!failedFinalizationOnce) {
      failedFinalizationOnce = true;
      throw Object.assign(new Error('Local storage failure rehearsal'), { code: 'LOCAL_STORAGE_REHEARSAL' });
    }
    return legal.finalizeAcceptedDocument(args);
  },
});
const app = express();
app.use(express.json());
app.use('/api/marriage-support', memberRouter);
app.use('/api/loans', loanMemberRouter);
app.use('/api/admin/marriage-support', adminRouter);
app.use('/api/initiatives', initiativesRouter);
app.use('/api/initiatives-enhanced', initiativesAdminRouter);
for (const [method, suffix, handler] of [
  ['get', '/:id', handlers.getMy], ['get', '/:id/pdf', handlers.downloadPdf],
  ['post', '/:id/challenge', handlers.requestAcceptanceChallenge], ['post', '/:id/verify-and-accept', handlers.verifyAndAccept],
  ['post', '/:id/finalize', handlers.retryFinalization],
]) {
  assert.equal(typeof handler, 'function', suffix);
  app[method](`/api/legal-documents${suffix}`, authenticateToken, handler);
}
const role = id => id === ids.admin ? 'super_admin' : 'member';
const api = (method, route, id = ids.beneficiary) => request(app)[method](route).set('Authorization', `Bearer ${jwt.sign({ id, role: role(id) }, process.env.JWT_SECRET, { expiresIn: '1h' })}`);
let passed = 0;
const check = (label, condition, detail = null) => { assert(condition, `${label}${detail ? `: ${JSON.stringify(detail)}` : ''}`); passed++; console.log(`PASS ${label}`); };
const success = (label, response, status = 200) => { check(label, response.status === status && response.body.success === true, response.body); return response.body.data; };
let requestId, documentId;
try {
  for (const [index, [name,id]] of Object.entries(ids).entries()) {
    await query(`INSERT INTO members(id,full_name,full_name_ar,phone,membership_number,status,is_active,gender,date_of_birth,national_id)
      VALUES($1,$2,$2,$3,$4,'active',true,'male','1990-01-01',$5)`, [id,`مشارك تجريبي ${name}`,`+96655090000${index}`,`LOCAL-${id}`,`100000000${index}`]);
    await query('INSERT INTO user_notification_preferences(member_id,enable_whatsapp,enable_push,enable_email) VALUES($1,false,false,false)', [id]);
  }
  await query("INSERT INTO marriage_support_settings(id) VALUES(1) ON CONFLICT DO NOTHING");
  await query("INSERT INTO users(id,member_id,role,full_name_ar) VALUES($1,$1,'super_admin','إدارة الاختبار المحلي')",[ids.admin]);
  const notificationMigration = await readFile(new URL('../../migrations/20260901_notification_outbox_foundation.sql', import.meta.url), 'utf8');
  await query(notificationMigration.match(/INSERT INTO public\.notification_message_templates[\s\S]+?DO NOTHING;/)[0]);
  for (const template of WORKFLOW_LEGAL_TEMPLATES) {
    const draft = await legal.createDraftLegalTemplate({ templateKey:template.template_key,documentType:template.document_type,
      version:1,titleAr:template.title_ar,content:template.content_json,participantRoles:template.participant_roles_json,
      createdBy:ids.admin,createdByRole:'super_admin' });
    await legal.approveDraftLegalTemplate({templateId:draft.id,approvedBy:ids.admin,approvedByRole:'super_admin',effectiveAt:new Date(Date.now()-1000)});
  }
  const created = success('create marriage request', await api('post','/api/marriage-support').send({ national_id:'LOCAL-TEST',spouse_name_ar:'زوجة اختبارية',marriage_date:'2026-09-01' }),201);
  requestId = created.id;
  const adminPath = `/api/admin/marriage-support/${requestId}`;
  const memberPath = `/api/marriage-support/me/${requestId}`;
  check('outsider cannot view marriage request', (await api('get',memberPath,ids.outsider)).status === 404);
  success('committee starts review',await api('post',`${adminPath}/start-review`,ids.admin).send({}));
  const initiativeResponse=await api('post','/api/initiatives-enhanced',ids.admin).send({title_ar:'مبادرة زواج محلية تجريبية',description_ar:'اختبار دورة مساهمة مع إيصال واعتماد',target_amount:20000,status:'active'});
  check('create marriage initiative',initiativeResponse.status===201,initiativeResponse.body);
  const initiativeId=initiativeResponse.body.initiative.id;
  success('link initiative to marriage request',await api('post',`${adminPath}/link-initiative`,ids.admin).send({initiative_id:initiativeId}));
  const contributePath=`/api/initiatives/${initiativeId}/contribute`;
  check('contribution needs receipt',(await api('post',contributePath).send({amount:20000})).status===400);
  const receiptFile=Buffer.from('%PDF-1.4\n% Local receipt test fixture only\n%%EOF');
  const contributionKey=randomUUID();
  const contribution=success('submit contribution with local archived receipt',await api('post',contributePath,ids.outsider)
    .field('amount','20000').field('client_request_id',contributionKey).attach('receipt',receiptFile,{filename:'local-receipt.pdf',contentType:'application/pdf'}),201);
  check('pending ananiya is excluded from calculation',await marriage.countPreviousAnaniyat(ids.outsider)===0);
  const contributionRetry=success('contribution retry returns original',await api('post',contributePath,ids.outsider).send({amount:20000,client_request_id:contributionKey}));
  check('contribution is not duplicated',contributionRetry.id===contribution.id);
  const approvePath=`/api/initiatives-enhanced/donations/${contribution.id}/approve`;
  check('member cannot approve own contribution',(await api('patch',approvePath).send({})).status===403);
  success('admin approves contribution',await api('patch',approvePath,ids.admin).send({}));
  success('approval retry is safe',await api('patch',approvePath,ids.admin).send({}));
  const totals=(await query('SELECT current_amount FROM initiatives WHERE id=$1',[initiativeId])).rows[0];
  check('initiative counts approved contribution once',Number(totals.current_amount)===20000,totals);
  check('approved ananiya is included once',await marriage.countPreviousAnaniyat(ids.outsider)===1);
  check('member cannot open signing', (await api('post',`${adminPath}/generate-pdf`).send({})).status === 403);
  success('committee enters calculation and two witnesses', await api('post',`${adminPath}/enter-data`,ids.admin).send({ contributions_sum:20000,witness_1_id:ids.witness_1,witness_2_id:ids.witness_2 }));
  check('beneficiary cannot also represent committee', (await api('post',`${adminPath}/generate-pdf`,ids.admin).send({committee_chair_member_id:ids.beneficiary})).status === 409);
  const issued = success('issue document with explicitly selected committee member',await api('post',`${adminPath}/generate-pdf`,ids.admin).send({committee_chair_member_id:ids.committee_chair}));
  documentId = issued.legal_document_instance_id;
  const docPath = `/api/legal-documents/${documentId}`;
  const resolved = await resolveLegalDocumentSubject({subjectType:'marriage_support_declaration',subjectId:requestId,memberId:ids.beneficiary});
  check('subject lookup returns issued marriage document',resolved.available && resolved.document.id === documentId);
  check('document preserves calendar dates',resolved.document.payload_snapshot.data.application.date_of_birth==='1990-01-01'
    && resolved.document.payload_snapshot.data.application.marriage_date==='2026-09-01');
  await writeFile(path.join(output,'issued-document.json'), JSON.stringify(resolved.document));
  const preview = await api('get',`${docPath}/pdf`);
  check('unsigned PDF readable',preview.status===200 && preview.body.subarray(0,5).toString()==='%PDF-');
  await writeFile(path.join(output,'marriage-before-signing.pdf'),preview.body);
  check('outsider cannot fetch legal PDF',(await api('get',`${docPath}/pdf`,ids.outsider)).status===404);
  check('early witness challenge is rejected',(await api('post',`${docPath}/challenge`,ids.witness_1).send({})).body.code==='DOCUMENT_ACCEPTANCE_OUT_OF_ORDER');
  check('legacy direct signing cannot bypass document OTP',(await api('post',`${memberPath}/sign`).send({})).body.code==='LEGAL_DOCUMENT_ACCEPTANCE_REQUIRED');
  const sequence = ['beneficiary','witness_1','witness_2','committee_chair'];
  for (const [index,signer] of sequence.entries()) {
    const memberId=ids[signer];
    const before = success(`${signer}: own request readable`,await api('get',memberPath,memberId));
    check(`${signer}: correct turn and completed count`,before.can_current_user_sign===true && before.next_signer_role===signer && before.signature_summary.signed_count===index,before.signature_summary);
    const challenge = await api('post',`${docPath}/challenge`,memberId).send({});
    check(`${signer}: OTP issued`,challenge.status===202,challenge.body);
    const phone=(await query('SELECT phone FROM members WHERE id=$1',[memberId])).rows[0].phone;
    const code=codes.get(phone); assert(code);
    if(index===0) {
      const wrong=code==='000000'?'111111':'000000';
      check('wrong OTP rejected without recording acceptance',(await api('post',`${docPath}/verify-and-accept`,memberId).send({challenge_id:challenge.body.challenge_id,code:wrong})).status===400);
    }
    const accepted=success(`${signer}: OTP acceptance saved`,await api('post',`${docPath}/verify-and-accept`,memberId).send({challenge_id:challenge.body.challenge_id,code}));
    check(`${signer}: durable matching receipt`,accepted.receipt.document_hash===issued.pdf_data_hash && Boolean(accepted.receipt.receipt_number));
    check(`${signer}: replay cannot create another acceptance`,(await api('post',`${docPath}/verify-and-accept`,memberId).send({challenge_id:challenge.body.challenge_id,code})).status===409);
    const after=success(`${signer}: refreshed state readable`,await api('get',memberPath,memberId));
    check(`${signer}: progress moves exactly once`,after.signature_summary.signed_count===index+1 && after.next_signer_role===(sequence[index+1]||null) && !after.can_current_user_sign,after.signature_summary);
    const admin=success(`${signer}: admin sees same progress`,await api('get',adminPath,ids.admin));
    check(`${signer}: admin count synchronized`,admin.signature_summary.signed_count===index+1);
    if(index===3) check('storage failure preserves all signatures and advertises retry',accepted.fully_accepted && accepted.final_pdf_pending && after.status==='awaiting_signatures');
  }
  const finalized=success('retry final PDF and synchronize request',await api('post',`${docPath}/finalize`,ids.committee_chair).send({}));
  check('final PDF completed and workflow synchronized',finalized.document.status==='completed' && finalized.workflow_sync_pending!==true);
  const finalPdf=await api('get',`${docPath}/pdf`);
  check('final PDF readable',finalPdf.status===200 && finalPdf.body.subarray(0,5).toString()==='%PDF-');
  await writeFile(path.join(output,'marriage-after-signing.pdf'),finalPdf.body);
  await writeFile(path.join(output,'completed-document.json'),JSON.stringify(finalized.document));
  success('repeat finalization is safe',await api('post',`${docPath}/finalize`,ids.committee_chair).send({}));
  const completed=success('marriage reaches signatures complete',await api('get',memberPath));
  check('all four approvals represented',completed.status==='signatures_complete' && completed.signatures.length===4);
  success('chairman approves completed signatures',await api('post',`${adminPath}/chairman-approve`,ids.admin).send({}));
  const paymentBody={amount:10000,installment_count:10,first_due_date:'2026-11-01'};
  success('local disbursement and repayment schedule',await api('post',`${adminPath}/disburse`,ids.admin).send(paymentBody));
  const replay=await api('post',`${adminPath}/disburse`,ids.admin).send(paymentBody);
  check('disbursement retry is idempotent',replay.status===200 && replay.body.idempotent_replay===true,replay.body);
  const done=success('completed marriage visible to beneficiary',await api('get',memberPath));
  check('completed request has repayment plan',done.status==='completed' && Boolean(done.repayment_plan));
  const lateFinalize=success('finalization stays safe after disbursement',await api('post',`${docPath}/finalize`,ids.committee_chair).send({}));
  check('completed request does not report false synchronization failure',lateFinalize.workflow_sync_pending!==true);
  const archive=await api('get',`/api/marriage-support/${requestId}/pdf`);
  check('request archive returns exact signed PDF',archive.status===200 && archive.body.equals(finalPdf.body));
  check('outsider cannot open request archive',(await api('get',`/api/marriage-support/${requestId}/pdf`,ids.outsider)).status===403);
  const legacyId=randomUUID();
  await query(`INSERT INTO marriage_support_requests(id,sequence_number,sequence_year,sequence_in_year,
    member_id,applicant_name,national_id,spouse_name_ar,marriage_date,status,final_amount,witness_1_id,witness_2_id,
    committee_chair_id,pdf_data_hash,pdf_url,pdf_generated_at)
    VALUES($1,'2099-0001',2099,1,$2,'طلب تاريخي تجريبي','LOCAL','زوجة اختبارية','2026-01-01',
    'awaiting_signatures',10000,$3,$4,$5,$6,'/local-legacy.pdf','2026-01-01')`,
    [legacyId,ids.beneficiary,ids.witness_1,ids.witness_2,randomUUID(),'a'.repeat(64)]);
  const legacyPath=`/api/admin/marriage-support/${legacyId}/generate-pdf`;
  const missingIdentity=await api('post',legacyPath,ids.admin).send({});
  check('reproduces old missing committee membership',missingIdentity.status===409 && missingIdentity.body.code==='MARRIAGE_CHAIR_MEMBER_REQUIRED');
  const repaired=success('unsigned historical request recovers with selected committee member',await api('post',legacyPath,ids.admin).send({committee_chair_member_id:ids.committee_chair}));
  check('historical stamp preserved and new document linked',repaired.pdf_data_hash==='a'.repeat(64) && repaired.pdf_url==='/local-legacy.pdf' && Boolean(repaired.legal_document_instance_id));
  check('repair does not invent any acceptance',(await query('SELECT count(*)::int AS n FROM legal_document_acceptances WHERE instance_id=$1',[repaired.legal_document_instance_id])).rows[0].n===0);
  check('issued document cannot be reassigned',(await api('post',legacyPath,ids.admin).send({committee_chair_member_id:ids.outsider})).status===409);
  const loanPayload={applicant_name:'مستفيد تمويل تجريبي',national_id:'1000000004',date_of_birth:'1990-01-01',employment_type:'government',monthly_salary:12000,monthly_obligations:1000,requested_item_amount:3000};
  const preparedLoan=success('financing declaration prepared through member route',await api('post','/api/loans/legal-document',ids.outsider).send(loanPayload),201);
  const loanDocPath=`/api/legal-documents/${preparedLoan.legal_document.id}`;
  const loanChallenge=await api('post',`${loanDocPath}/challenge`,ids.outsider).send({});
  check('financing OTP challenge issued',loanChallenge.status===202,loanChallenge.body);
  const loanAccepted=success('financing acceptance and PDF finalized',await api('post',`${loanDocPath}/verify-and-accept`,ids.outsider).send({challenge_id:loanChallenge.body.challenge_id,code:codes.get('+966550900004')}));
  check('financing acceptance is complete',loanAccepted.completed===true && !loanAccepted.workflow_sync_pending);
  const loanPdf=await api('get',`${loanDocPath}/pdf`,ids.outsider);
  check('financing signed PDF is available',loanPdf.status===200 && loanPdf.body.subarray(0,5).toString()==='%PDF-');
  const loanSubmission=api('post','/api/loans',ids.outsider);
  for(const [key,value] of Object.entries({...loanPayload,legal_document_instance_id:preparedLoan.legal_document.id})) loanSubmission.field(key,String(value));
  for(const name of ['id_copy','salary_certificate','financial_statement']) loanSubmission.attach(name,receiptFile,{filename:`${name}.pdf`,contentType:'application/pdf'});
  const loanCreated=success('signed financing request submits with attachments',await loanSubmission,201);
  check('financing submission retains declaration identity',loanCreated.id===preparedLoan.planned_request_id);
  const loanDetail=success('member can reopen signed financing request',await api('get',`/api/loans/me/${loanCreated.id}`,ids.outsider));
  check('financing request retains three required attachments',loanDetail.documents.length===3 && loanDetail.legal_document_instance_id===preparedLoan.legal_document.id);
  check('admin actions retain audit evidence',(await query('SELECT count(*)::int AS n FROM audit_logs WHERE user_id=$1',[ids.admin])).rows[0].n>=5);
  check('local workflow has no external delivery jobs',(await query('SELECT count(*)::int AS n FROM notification_outbox')).rows[0].n===0);
  console.log(JSON.stringify({success:true,checks:passed,external_messages:0,real_payments:0,output}));
} finally { await pool.end(); }
