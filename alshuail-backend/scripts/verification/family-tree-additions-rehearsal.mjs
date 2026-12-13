import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Disposable local PostgreSQL only; never send messages or create production fixtures.
const databaseUrl = new URL(process.env.DATABASE_URL || 'postgresql://127.0.0.1:55447/codex_family_tree_20261002');
assert(['127.0.0.1','localhost'].includes(databaseUrl.hostname));
assert(databaseUrl.pathname.startsWith('/codex_family_tree_'));
process.env.DATABASE_URL = databaseUrl.href;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'family-tree-local-rehearsal-only-not-a-production-secret';
process.env.CSRF_SECRET = 'family-tree-local-csrf-only-not-a-production-secret';
globalThis.fetch = async () => { throw new Error('External network disabled in family-tree rehearsal'); };
const { query, pool } = await import('../../src/services/database.js');
const express = (await import('express')).default;
const jwt = (await import('jsonwebtoken')).default;
const request = (await import('supertest')).default;
const { default: routes } = await import('../../src/routes/familyTree.js');
const app = express(); app.use(express.json()); app.use('/api/family-tree', routes);
const root = '/api/family-tree/addition-requests';
const userId = randomUUID(), otherId = randomUUID(), motherId = randomUUID(), adminId = randomUUID(), branchId = randomUUID();
const token = id => jwt.sign({ id, role: id === adminId ? 'super_admin' : 'member' }, process.env.JWT_SECRET, { expiresIn: '5m' });
const api = (method, path, user = userId) => request(app)[method](path).set('Authorization', `Bearer ${token(user)}`);
let passed = 0;
const check = (name, condition) => { assert(condition, name); passed++; console.log(`PASS ${name}`); };
const counts = async () => (await query(`SELECT (SELECT count(*)::int FROM members) AS members,
  (SELECT count(*)::int FROM family_relationships) AS relations,(SELECT count(*)::int FROM notifications) AS notifications`)).rows[0];
const submit = (relation, names, user = userId) => api('post', root, user).send({ relation_type: relation, name_parts: names, client_request_id: randomUUID() });
try {
  await query(await readFile(new URL('../../migrations/20261002_family_tree_addition_requests.sql', import.meta.url), 'utf8'));
  await query('INSERT INTO family_branches(id,branch_name,branch_name_ar) VALUES($1,$2,$2)', [branchId, 'فرع تجريبي محلي']);
  for (const [id,name,gender] of [[userId,'أب تجريبي','male'],[otherId,'عضو آخر تجريبي','male'],[motherId,'أم تجريبية','female']]) {
    await query(`INSERT INTO members(id,full_name,full_name_ar,gender,status,is_active,family_branch_id,membership_number)
      VALUES($1,$2,$2,$3,'active',true,$4,$5)`, [id, name, gender, branchId, `TEST-${id}`]);
  }
  const initial = await counts();
  const son = await submit('son', ['محمد','عبد الله','سعيد','سالم','حسن']);
  const daughter = await submit('daughter', ['فاطمة','عبد الله']);
  const wife = await submit('wife', ['مريم','علي','حسن']);
  check('three permitted relative types accept individually entered ancestry', [son,daughter,wife].every(r => r.status === 201 && r.body.data.status === 'pending'));
  assert.deepEqual(await counts(), initial); check('pending requests create neither tree members nor relations nor notifications', true);
  check('name segments including compound names are retained', son.body.data.name_parts[1] === 'عبد الله' && son.body.data.name_parts.length === 5);
  check('unsupported relative type rejected', (await submit('father', ['اسم'])).status === 400);
  check('blank intermediate name rejected', (await submit('son', ['اسم','','جد'])).status === 400);
  check('single given name accepted', (await submit('son', ['خالد'])).status === 201);
  check('member cannot force immediate linkage', (await api('post', root).send({ relation_type:'son',name_parts:['شخص'],anchor_member_id:otherId })).status === 400);
  check('member cannot spoof requester', (await api('post', root).send({ relation_type:'wife',name_parts:['شخص'],requester_member_id:otherId })).status === 400);
  const duplicate = await submit('son', ['محمد','عبد الله','سعيد','سالم','حسن']);
  check('duplicate pending request is idempotent', duplicate.body.data.id === son.body.data.id);
  const retry = await api('post', root).send({ relation_type:'son',name_parts:son.body.data.name_parts,client_request_id:son.body.data.client_request_id });
  check('retry retains original request', retry.body.data.id === son.body.data.id);
  check('same idempotency key cannot change payload', (await api('post', root).send({ relation_type:'wife',name_parts:['مختلف'],client_request_id:son.body.data.client_request_id })).status === 409);
  check('member sees only own submissions', (await api('get', `${root}/mine`, otherId)).body.data.length === 0);
  check('anonymous request rejected', (await request(app).get(`${root}/mine`)).status === 401);
  check('member cannot access admin queue', (await api('get', `${root}/admin`)).status === 403);
  check('member cannot approve', (await api('post', `${root}/admin/${son.body.data.id}/review`).send({ decision:'approve' })).status === 403);
  check('pending people excluded from family endpoint', (await api('get', `${root}/my-family`)).body.data.children.length === 0);
  check('admin must select an anchor', (await api('post', `${root}/admin/${son.body.data.id}/review`, adminId).send({ decision:'approve' })).status === 400);
  const review = { decision:'approve', anchor_member_id:userId,anchor_role:'father' };
  const concurrent = await Promise.all([1,2].map(() => api('post', `${root}/admin/${son.body.data.id}/review`, adminId).send(review)));
  check('concurrent approvals publish exactly once', concurrent.filter(r => r.status === 200).length === 1 && concurrent.filter(r => r.status === 409).length === 1);
  const sonId = concurrent.find(r => r.status === 200).body.data.approved_member_id;
  check('approved son visible with correct parent', (await api('get', `${root}/my-family`)).body.data.children.some(m => m.id === sonId));
  check('wrong parent gender rejected', (await api('post', `${root}/admin/${daughter.body.data.id}/review`, adminId).send({ ...review,anchor_member_id:motherId })).status === 400);
  check('daughter can link to mother after review', (await api('post', `${root}/admin/${daughter.body.data.id}/review`, adminId).send({ ...review,anchor_member_id:motherId,anchor_role:'mother' })).status === 200);
  const wifeResult = await api('post', `${root}/admin/${wife.body.data.id}/review`, adminId).send({ decision:'approve',anchor_member_id:userId,anchor_role:'husband' });
  check('wife approved as spouse', wifeResult.status === 200);
  const spouse = (await query('SELECT parent_member_id,family_branch_id,spouse_id FROM members WHERE id=$1',[wifeResult.body.data.approved_member_id])).rows[0];
  check('wife ancestry is not inherited from husband', spouse.parent_member_id === null && spouse.family_branch_id === null && spouse.spouse_id === userId);
  check('wife appears in approved family', (await api('get', `${root}/my-family`)).body.data.spouses.length === 1);
  const rejected = await submit('daughter', ['اسم','مرفوض']);
  check('rejection requires explanation', (await api('post', `${root}/admin/${rejected.body.data.id}/review`, adminId).send({ decision:'reject' })).status === 400);
  const beforeReject = await counts();
  check('admin can reject with reason', (await api('post', `${root}/admin/${rejected.body.data.id}/review`, adminId).send({ decision:'reject',note:'تحتاج الأسماء للتصحيح' })).status === 200);
  assert.deepEqual(await counts(), beforeReject); check('rejection does not change tree', true);
  const existingRequest = await submit('son', ['عضو','موجود']);
  const beforeExisting = await counts();
  check('existing member can be linked without duplication', (await api('post', `${root}/admin/${existingRequest.body.data.id}/review`, adminId).send({ ...review,existing_member_id:otherId })).status === 200);
  check('existing linkage creates no member record', (await counts()).members === beforeExisting.members);
  const cycleRequest = await submit('son', ['محاولة','دائرة']);
  check('ancestry cycle rejected', (await api('post', `${root}/admin/${cycleRequest.body.data.id}/review`, adminId).send({ ...review,anchor_member_id:sonId,existing_member_id:userId })).status === 409);
  const beforeLegacy = await counts();
  check('legacy add-child is converted to a pending request', (await api('post','/api/family-tree/add-child').send({ full_name:'ابن قديم',gender:'male' })).status === 202);
  assert.deepEqual(await counts(), beforeLegacy); check('old clients cannot bypass approval', true);
  check('no notification created throughout request and review workflows', (await counts()).notifications === initial.notifications);
  console.log(JSON.stringify({ success:true,checks:passed,database:databaseUrl.pathname,external_messages:0 }));
} finally { await pool.end(); }
