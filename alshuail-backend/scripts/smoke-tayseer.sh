#!/bin/sh

# Uses a disposable PostgreSQL database on the local Unix socket.
set -eu
cd "$(dirname "$0")/.."
tayseer_db="tayseer_smoke_$(date +%s)_$$"
createdb "$tayseer_db"
trap 'dropdb "$tayseer_db"' EXIT
psql -X -v ON_ERROR_STOP=1 -d "$tayseer_db" <<'SQL'
CREATE TABLE members (id uuid PRIMARY KEY, membership_number text, phone text, membership_status text, is_active boolean, full_name text, deleted_at timestamptz);
CREATE TABLE users (id uuid PRIMARY KEY, phone text, email text, member_id uuid);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL, user_id uuid,
  title text, title_ar text, message text, message_ar text, type text, notification_type text,
  priority text, is_read boolean, read boolean, related_id uuid, related_type text,
  action_url text, metadata jsonb, status text, sent_at timestamptz, created_at timestamptz,
  idempotency_key text
);
CREATE UNIQUE INDEX notification_idempotency ON notifications(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE payments (beneficiary_id uuid, payer_id uuid, amount numeric, status text, category text, payment_type text);
CREATE TABLE loan_requests (member_id uuid, status text);
CREATE TABLE financing_repayment_plans (member_id uuid, status text, program_type text);
SQL
psql -X -v ON_ERROR_STOP=1 -d "$tayseer_db" -f migrations/20261209_tayseer.sql
NODE_ENV=test TAYSEER_INTAKE_ENABLED=true JWT_SECRET=tayseer-local-test-key CSRF_SECRET=tayseer-local-test-csrf DATABASE_URL="postgresql:///$tayseer_db?host=%2Ftmp" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import http from 'supertest';
import tayseerStaff from './src/routes/tayseerStaff.js';
import tayseer from './src/routes/tayseer.js';
import { memberRouter as legacyLoans } from './src/routes/loans.js';
import { closePool } from './src/config/database.js';
import { refreshTayseerArrears } from './src/services/tayseerReminders.js';
import { addTayseerSupportMovement, getTayseerReport } from './src/services/tayseerReports.js';
import { randomUUID } from 'node:crypto';
import { isOwnTayseerRequest, updateTayseerSale, recordTayseerCollection } from './src/services/tayseerSale.js';
import { pool } from './src/services/database.js';
import { submitTayseerRequest, validateApplication, tayseerMemberContext } from './src/services/tayseerIntake.js';

try {
  const member = randomUUID();
  await pool.query("INSERT INTO members VALUES ($1,'10001','55500000','active',true,'Test member',NULL)", [member]);
  await pool.query("INSERT INTO payments VALUES ($1,NULL,2999,'approved','subscription',NULL)", [member]);
  const body = { name: 'Test applicant', nationalId: '1234567890', employment: 'unemployed',
    goodsType: 'Test goods', description: 'Test description', purchasePrice: '5000.01', accepted: '1', acceptedFee: '70000' };
  const files = Object.fromEntries(['simah_report','bank_statement'].map(fieldname => [
    fieldname, [{ fieldname, mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }],
  ]));
  assert.throws(() => validateApplication({ ...body, employment: 'employed' }, files), { statusCode: 400 });
  const salary = { fieldname: 'salary_certificate', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
  assert.equal(validateApplication({ ...body, employment: 'employed' }, { ...files, salary_certificate: [salary] }).files.length, 3);
  const context = await tayseerMemberContext(pool, member);
  assert.equal(context.paidSubscriptions, 299900);
  assert.equal(context.requiresException, true);
  await pool.query("INSERT INTO financing_repayment_plans VALUES ($1,'active','family_financing')", [member]);
  await assert.rejects(submitTayseerRequest(member, body, files), { statusCode: 409 });
  await pool.query("UPDATE financing_repayment_plans SET status = 'paid'");
  await pool.query("INSERT INTO tayseer_drafts VALUES ($1, '{}', now())", [member]);
  const outcomes = await Promise.allSettled([submitTayseerRequest(member, body, files), submitTayseerRequest(member, body, files)]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = outcomes.find(result => result.status === 'rejected');
  assert.equal(rejected.reason.statusCode, 409);
  const { rows: [request] } = await pool.query('SELECT * FROM tayseer_requests');
  assert.equal((await pool.query('SELECT member_id FROM tayseer_drafts')).rowCount, 0);
  assert.equal(request.service_fee, 70000);
  assert.equal(request.requires_exception, true);
  assert.equal((await pool.query('SELECT kind FROM tayseer_documents')).rowCount, 2);
  assert.equal((await pool.query('SELECT id FROM tayseer_events')).rowCount, 1);
  const actor = { id: randomUUID(), name: 'Staff' };
  const memberActor = { id: member, name: 'Member' };
  const proof = { mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
  const action = (action, body = {}, currentActor = actor) =>
    updateTayseerSale({ requestId: request.id, action, actor: currentActor, body, file: proof });
  const app = express();
  app.use(express.json());
  app.use('/member', tayseer);
  app.use('/staff', tayseerStaff);
  app.use('/legacy', legacyLoans);
  const token = (id, role = 'admin') => `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}`;
  await http(app).get('/member/availability').set('Authorization', token(member, 'member')).expect(200, { enabled: true });
  await http(app).post('/legacy').set('Authorization', token(member, 'member')).expect(409);
  await assert.rejects(pool.query("UPDATE tayseer_events SET reason = 'altered'"), { code: 'P0001' });
  const requestPath = `/staff/requests/${request.id}`;
  const intake = randomUUID();
  const committee = randomUUID();
  const executive = randomUUID();
  await pool.query("INSERT INTO tayseer_staff VALUES ($1,'intake'),($2,'committee'),($3,'executive')", [intake, committee, executive]);
  await http(app).get(requestPath).set('Authorization', token(randomUUID())).expect(403);
  await http(app).get(`/member/requests/${request.id}`).set('Authorization', token(randomUUID(), 'member')).expect(403);
  // Fund admins are members too: any member account may use Tayseer whatever its role.
  const adminMember = randomUUID();
  await pool.query("INSERT INTO members VALUES ($1,'10002','966511112222','active',true,'Admin member',NULL)", [adminMember]);
  for (const role of ['admin', 'financial_manager', 'operational_manager']) {
    await http(app).get('/member/availability').set('Authorization', token(adminMember, role)).expect(200, { enabled: true });
  }
  const adminIntake = await http(app).get('/member/intake').set('Authorization', token(adminMember, 'admin')).expect(200);
  assert.equal(adminIntake.body.hasOpenRequest, false);
  await http(app).get(`/member/requests/${request.id}`).set('Authorization', token(adminMember, 'admin')).expect(404);
  // Accounts that are not members (staff-only users, Brouj) are refused.
  await http(app).get('/member/availability').set('Authorization', token(randomUUID(), 'brouj_partner')).expect(403);
  await http(app).get('/member/availability').set('Authorization', token('not-a-uuid', 'admin')).expect(403);
  // The applicant's own staff account (users id differs, same phone) cannot act on the request.
  const linkedStaff = randomUUID();
  await pool.query("INSERT INTO users VALUES ($1,'+965 5550 0000',NULL)", [linkedStaff]);
  await pool.query("INSERT INTO tayseer_staff VALUES ($1,'intake')", [linkedStaff]);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(linkedStaff)).send({ status: 'in_review' }).expect(409);
  assert.equal((await pool.query('SELECT status FROM tayseer_requests WHERE id = $1', [request.id])).rows[0].status, 'submitted');
  assert.equal(await isOwnTayseerRequest(pool, member, { id: linkedStaff }), true);
  assert.equal(await isOwnTayseerRequest(pool, member, { id: intake }), false);
  // Linked through users.member_id with no phone or e-mail.
  const linkedById = randomUUID();
  await pool.query('INSERT INTO users (id, member_id) VALUES ($1, $2)', [linkedById, member]);
  await pool.query("INSERT INTO tayseer_staff VALUES ($1,'intake')", [linkedById]);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(linkedById)).send({ status: 'in_review' }).expect(409);
  await http(app).get(requestPath).set('Authorization', token(linkedById)).expect(404);
  await http(app).get(`${requestPath}/documents/simah_report`).set('Authorization', token(linkedById)).expect(404);
  assert.equal((await http(app).get('/staff/requests').set('Authorization', token(linkedById)).expect(200)).body.requests.length, 0);
  assert.equal((await http(app).get('/staff/requests').set('Authorization', token(intake)).expect(200)).body.requests.length, 1);
  await http(app).get(requestPath).set('Authorization', token(intake)).expect(200);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(intake)).send({ status: 'in_review' }).expect(200);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(intake)).send({ status: 'recommended' }).expect(403);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(committee)).send({ status: 'recommended' }).expect(200);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(executive)).send({ status: 'approved' }).expect(400);
  await http(app).post(`${requestPath}/status`).set('Authorization', token(executive)).send({ status: 'approved', reason: 'Documented test exception' }).expect(200);
  await assert.rejects(action('record_delivery'), { statusCode: 409 });
  await assert.rejects(action('start_purchase', {}, { id: linkedStaff }), { statusCode: 403 });
  await action('start_purchase');
  await assert.rejects(action('record_purchase', { supplier: 'Seller', purchaseDate: '2026-01-01', amount: '5000' }), { statusCode: 400 });
  await action('record_purchase', { supplier: 'Seller', purchaseDate: '2026-01-01', amount: '5000.01' });
  const contract = { contractDate: '2026-01-01', contractNumber: 'sample' };
  await assert.rejects(action('prepare_contract', { ...contract, installments: JSON.stringify([{ dueDate: '2026-12-02', amount: 570001 }]) }), { statusCode: 400 });
  await action('prepare_contract', { ...contract, installments: JSON.stringify([{ dueDate: '2026-02-01', amount: 570001 }]) });
  await assert.rejects(action('accept_contract', { accepted: '1' }), { statusCode: 403 });
  await action('accept_contract', { accepted: '1' }, memberActor);
  await action('record_note', { reference: 'note-ref' });
  await action('record_delivery', { deliveryDate: '2026-01-10' });
  await action('activate');
  const collect = (amount, reference, feeAmount = '0') => recordTayseerCollection({
    requestId: request.id, actor, today: '2026-03-03', file: proof,
    body: { number: '1', amount, reference, feeAmount, paymentDate: '2026-03-03' },
  });
  await refreshTayseerArrears();
  await refreshTayseerArrears();
  assert.equal((await pool.query('SELECT status FROM tayseer_requests')).rows[0].status, 'defaulted');
  const noticeTypes = (await pool.query('SELECT notification_type FROM notifications ORDER BY created_at')).rows.map(row => row.notification_type);
  console.log('tayseer notices:', noticeTypes.join(','));
  assert.equal(noticeTypes.filter(type => type === 'tayseer_defaulted').length, 1);
  await refreshTayseerArrears();
  assert.equal((await pool.query("SELECT id FROM notifications WHERE notification_type = 'tayseer_defaulted'")).rowCount, 1);
  await assert.rejects(recordTayseerCollection({
    requestId: request.id, actor: { id: linkedStaff }, today: '2026-03-03', file: proof,
    body: { number: '1', amount: '1', reference: 'own', feeAmount: '0', paymentDate: '2026-03-03' },
  }), { statusCode: 403 });
  await assert.rejects(collect('5700.02', 'too-much', '700'), { statusCode: 400 });
  assert.equal((await collect('1', 'first')).status, 'defaulted');
  await assert.rejects(collect('1', 'first'), { statusCode: 409 });
  assert.equal((await collect('5699.01', 'last', '700')).status, 'completed');
  await addTayseerSupportMovement(actor, { kind: 'received', effectiveDate: '2026-01-01', tranche: 1, amount: '15000', reference: 'fund-1' });
  const report = await getTayseerReport({});
  assert.equal(report.summary.received, 1500000);
  assert.equal(report.summary.collected, 570001);
  assert.equal(report.summary.feesCollected, 70000);
  assert.equal(report.summary.completed, 1);
  assert.equal(report.summary.overdue, 0);
  console.log('Passed: admin-role members apply, non-members refused, own request blocked for linked staff account');
  console.log('Passed: authenticated role separation, idempotent in-app reminder and reconciled reports');
  console.log('Passed: purchase, contract rollback, authorized acceptance, delivery, partial collection, default, completion');
  console.log('Passed: migration, employment attachments, subscription warning, legacy open plan, concurrent submission, audit, fees');
} finally {
  await Promise.all([pool.end(), closePool()]);
}
JS
