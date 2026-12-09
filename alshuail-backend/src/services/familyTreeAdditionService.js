import { randomUUID, createHash } from 'node:crypto';
import { getClient, query } from './database.js';
import { syncSubscriptionSinceAddition } from './newMemberSubscriptionPolicy.js';
import { SUBSCRIPTION_POLICY } from '../constants/subscriptionPolicy.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const requireId = value => { if (!UUID.test(value || '')) { fail('معرّف الطلب أو العضو غير صالح'); } return value.toLowerCase(); };
const canonical = name => name.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const kuwaitToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuwait', year:'numeric', month:'2-digit', day:'2-digit' }).format(now);
const dateText = value => value instanceof Date ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : String(value || '').slice(0,10);
export function validateNameParts(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 64) { fail('اكتب الأسماء بالتسلسل، بدءًا باسم الشخص'); }
  return value.map(part => {
    if (typeof part !== 'string') { fail('كل خانة يجب أن تحتوي اسمًا'); }
    const clean = part.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!clean || clean.length > 80 || !/^[\p{L}\p{M} '’-]+$/u.test(clean)) { fail('اكتب اسمًا صالحًا في كل خانة، واحذف الخانات الفارغة'); }
    return clean;
  });
}
export function isOverTwenty(dob, on) {
  const [y,m,d] = dob.split('-').map(Number);
  // Compare calendar dates, not rounded year durations; birthday itself is age 20.
  return on > `${y+20}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
export function validateAddition(input, today = kuwaitToday()) {
  if (!['lineage','son','daughter','wife'].includes(input?.relation_type)) { fail('نوع الطلب غير صالح'); }
  if (['parent_member_id','spouse_id','anchor_member_id','requester_member_id','status','added_on'].some(key => input[key] !== undefined)) { fail('تحديد النسب واعتماد الطلب من صلاحيات الإدارة'); }
  const parts = validateNameParts(input.name_parts), relation = input.relation_type;
  if (relation === 'lineage' && (parts.length < 2 || canonical(parts.at(-1)) !== 'شعيل')) { fail('أكمل تسلسل اسمك ثم الأب والأجداد حتى شعيل'); }
  let dob = null, employed = null;
  if (relation === 'son' || relation === 'daughter') {
    dob = input.date_of_birth;
    if (typeof dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || !Number.isFinite(Date.parse(dob)) || new Date(`${dob}T00:00:00Z`).toISOString().slice(0,10) !== dob || dob > today || dob < '1900-01-01') { fail('تاريخ ميلاد الابن أو البنت مطلوب ويجب أن يكون صحيحًا وغير مستقبلي'); }
    if (relation === 'son' && isOverTwenty(dob, today)) {
      if (typeof input.is_employed !== 'boolean') { fail('هل الابن موظف؟ اختر نعم أو لا'); }
      employed = input.is_employed;
    }
  }
  return { parts, fullName: parts.join(' '), relation, dob, employed, addedOn: today, clientId: requireId(input.client_request_id || randomUUID()) };
}
async function transaction(work) {
  const client = await getClient();
  try { await client.query('BEGIN'); const result = await work(client); await client.query('COMMIT'); return result; }
  catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
async function member(client,id) {
  requireId(id);
  const row = (await client.query(`SELECT * FROM members WHERE id=$1 AND is_active=true AND deleted_at IS NULL AND status IS DISTINCT FROM 'suspended' FOR UPDATE`,[id])).rows[0];
  if (!row) { fail('لم يتم العثور على عضو نشط صالح للربط',404); } return row;
}
async function approvedLineage(client,id) {
  return (await client.query(`SELECT * FROM family_tree_addition_requests WHERE requester_member_id=$1 AND relation_type='lineage' AND status='approved'`,[id])).rows[0];
}
export function submitFamilyAddition(actorId,input) {
  requireId(actorId);
  const v = validateAddition(input);
  return transaction(async client => {
    await member(client,actorId);
    const existing = (await client.query(`SELECT * FROM family_tree_addition_requests WHERE requester_member_id=$1 AND
      (client_request_id=$2 OR (status='pending' AND relation_type=$3 AND normalized_name=$4)) ORDER BY created_at LIMIT 1`,[actorId,v.clientId,v.relation,canonical(v.fullName)])).rows[0];
    if (existing) {
      if (existing.relation_type!==v.relation || existing.full_name!==v.fullName || dateText(existing.date_of_birth)!==dateText(v.dob) || existing.is_employed!==v.employed) { fail('يوجد طلب بنفس الاسم أو معرّف الإرسال وبيانات مختلفة؛ راجع الطلب السابق',409); }
      return existing;
    }
    const lineage = await approvedLineage(client,actorId);
    if (v.relation==='lineage') {
      if (lineage || (await client.query(`SELECT 1 FROM family_tree_addition_requests WHERE requester_member_id=$1 AND relation_type='lineage' AND status='pending'`,[actorId])).rows.length) { fail('سبق إرسال تسلسل النسب؛ تابع حالة الطلب',409); }
    } else if (!lineage) { fail('يجب اعتماد تسلسل نسبك حتى شعيل قبل إضافة أفراد الأسرة',409); }
    const row = (await client.query(`INSERT INTO family_tree_addition_requests(requester_member_id,client_request_id,relation_type,name_parts,full_name,normalized_name,date_of_birth,is_employed,added_on)
      VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9) RETURNING *`,[actorId,v.clientId,v.relation,JSON.stringify(v.parts),v.fullName,canonical(v.fullName),v.dob,v.employed,v.addedOn])).rows[0];
    await client.query(`INSERT INTO family_tree_addition_history(request_id,actor_id,action) VALUES($1,$2,'submitted')`,[row.id,actorId]); return row;
  });
}
export async function listFamilyAdditions(actorId,{admin=false,status='pending'}={}) {
  if (!['pending','approved','rejected','all'].includes(status)) { fail('حالة الطلب غير صالحة'); }
  return (await query(`SELECT r.*,m.full_name AS requester_name,m.membership_number AS requester_number,a.full_name AS anchor_name,
    COALESCE(p.full_name,old.full_name) AS approved_name FROM family_tree_addition_requests r JOIN members m ON m.id=r.requester_member_id
    LEFT JOIN members a ON a.id=r.anchor_member_id LEFT JOIN family_tree_people p ON p.id=r.approved_person_id LEFT JOIN members old ON old.id=r.approved_member_id
    WHERE ($1::boolean OR r.requester_member_id=$2::uuid) AND ($3='all' OR r.status=$3) ORDER BY r.created_at DESC LIMIT 500`,[admin,requireId(actorId),status])).rows;
}
export async function familyAdditionCandidates(search='') {
  const term=String(search).trim().slice(0,120); if(term.length<2) { return []; }
  return (await query(`SELECT id,full_name,membership_number,gender,family_branch_id,parent_member_id,spouse_id FROM members
    WHERE is_active=true AND deleted_at IS NULL AND (full_name ILIKE $1 OR membership_number ILIKE $1) ORDER BY full_name,id LIMIT 40`,[`%${term.replace(/[\\%_]/g,'\\$&')}%`])).rows;
}
async function approveLineage(client,row,parts) {
  if(parts.length<2 || canonical(parts.at(-1))!=='شعيل') { fail('يجب أن ينتهي النسب بشعيل'); }
  const owner=await member(client,row.requester_member_id);
  let parent=null;
  // An identical complete ancestral path reuses the same tree node; names alone never merge people.
  for(let i=parts.length-1;i>=0;i--) {
    const key=createHash('sha256').update(JSON.stringify(parts.slice(i).map(canonical))).digest('hex');
    let person=(await client.query('SELECT * FROM family_tree_people WHERE lineage_key=$1',[key])).rows[0];
    if(i===0 && person && person.id!==owner.id) {
      if(person.member_id) { fail('النسب مطابق لعضو مسجل؛ راجع السجل لتجنب التكرار',409); }
      // A previously submitted ancestor can later identify himself as an existing fund member.
      // Keep descendants attached while replacing the tree-only identity with the member identity.
      const oldId=person.id;
      await client.query('UPDATE family_tree_people SET lineage_key=NULL WHERE id=$1',[oldId]);
      await client.query(`INSERT INTO family_tree_people(id,member_id,full_name,given_name,gender,family_branch_id,parent_member_id,generation_level,lineage_key,source_request_id)
        VALUES($1,$1,$2,$3,$4,$5,$6,$7,$8,$9)`,[owner.id,parts.join(' '),parts[0],owner.gender,owner.family_branch_id,parent,parts.length-1-i,key,row.id]);
      await client.query('UPDATE family_tree_people SET parent_member_id=$2 WHERE parent_member_id=$1',[oldId,owner.id]);
      await client.query('UPDATE family_tree_people SET spouse_id=$2 WHERE spouse_id=$1',[oldId,owner.id]);
      await client.query('UPDATE family_tree_addition_requests SET approved_person_id=$2 WHERE approved_person_id=$1',[oldId,owner.id]);
      await client.query('DELETE FROM family_tree_people WHERE id=$1',[oldId]);
      person={id:owner.id};
    }
    if(!person) {
      const id=i===0?owner.id:randomUUID();
      if(i===0) {
        const own=(await client.query('SELECT * FROM family_tree_people WHERE id=$1',[id])).rows[0];
        if(own) {
          if(own.parent_member_id && own.parent_member_id!==parent) { fail('للعضو نسب مسجل مختلف يحتاج مراجعة الإدارة',409); }
          await client.query(`UPDATE family_tree_people SET full_name=$2,given_name=$3,parent_member_id=$4,lineage_key=$5,generation_level=$6 WHERE id=$1`,[id,parts.join(' '),parts[0],parent,key,parts.length-1-i]);
          parent=id;
          continue;
        }
      }
      person=(await client.query(`INSERT INTO family_tree_people(id,member_id,full_name,given_name,gender,family_branch_id,parent_member_id,generation_level,lineage_key,source_request_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[id,i===0?owner.id:null,parts.slice(i).join(' '),parts[i],i===0?owner.gender:'male',i===0?owner.family_branch_id:null,parent,parts.length-1-i,key,row.id])).rows[0];
    }
    parent=person.id;
  }
  return { personId:owner.id,memberId:owner.id,anchorId:null,anchorRole:null };
}
async function approveRelative(client,row,parts,input,actorId) {
  if(!await approvedLineage(client,row.requester_member_id)) { fail('اعتمد تسلسل نسب مقدم الطلب أولًا',409); }
  const anchor=await member(client,row.requester_member_id);
  if(input.anchor_member_id && input.anchor_member_id!==anchor.id) { fail('يجب ربط الأسرة بمقدم الطلب صاحب النسب المعتمد'); }
  const wife=row.relation_type==='wife';
  if(wife && anchor.gender==='female') { fail('راجع جنس مقدم طلب إضافة الزوجة'); }
  const v=validateAddition({relation_type:row.relation_type,name_parts:parts,date_of_birth:dateText(row.date_of_birth),is_employed:row.is_employed},dateText(row.added_on));
  const eligible=v.relation==='son' && v.employed===true;
  const gender=v.relation==='son'?'male':'female';
  if((await client.query(`SELECT 1 FROM family_tree_people WHERE given_name=$1 AND (parent_member_id=$2 OR spouse_id=$2)`,[parts[0],anchor.id])).rows.length) { fail('يوجد فرد بهذا الاسم في الأسرة؛ راجع السجل لتجنب التكرار',409); }
  let personId=randomUUID(), memberId=null;
  if(input.existing_member_id) {
    const existing=await member(client,input.existing_member_id);
    if(existing.id===anchor.id || (existing.gender && existing.gender!==gender)) { fail('الشخص المختار لا يتوافق مع الطلب'); }
    if(wife ? existing.spouse_id && existing.spouse_id!==anchor.id : existing.parent_member_id && existing.parent_member_id!==anchor.id) { fail('للشخص صلة مسجلة مختلفة',409); }
    const cycle=await client.query(`WITH RECURSIVE chain AS (SELECT id,parent_member_id,ARRAY[id] path FROM family_tree_directory WHERE id=$1
      UNION ALL SELECT m.id,m.parent_member_id,c.path||m.id FROM family_tree_directory m JOIN chain c ON m.id=c.parent_member_id WHERE NOT m.id=ANY(c.path)) SELECT 1 FROM chain WHERE id=$2`,[anchor.id,existing.id]);
    if(cycle.rows.length || (await client.query('SELECT 1 FROM family_tree_people WHERE id=$1',[existing.id])).rows.length) { fail('الربط يتعارض مع نسب قائم؛ راجعه أولًا',409); }
    personId=existing.id; memberId=existing.id;
  } else if(eligible) {
    memberId=personId;
    const lineage=await approvedLineage(client,anchor.id);
    const fullName=[parts[0],...(lineage.reviewed_name_parts||lineage.name_parts)].join(' ');
    await client.query(`INSERT INTO members(id,full_name,full_name_ar,gender,date_of_birth,membership_number,membership_type,status,membership_status,is_active,family_branch_id,parent_member_id,created_by,subscription_started_on,additional_info)
      VALUES($1,$2,$2,'male',$3,$4,'regular','active','active',true,$5,$6,$7,$8,$9::jsonb)`,[personId,fullName,v.dob,null,anchor.family_branch_id,anchor.id,actorId,row.added_on,JSON.stringify({family_tree_request_id:row.id,is_employed:true})]);
    await client.query(`INSERT INTO subscriptions(member_id,amount,total_amount,paid_amount,remaining_amount,status,payment_status,start_date,next_payment_due,created_by,notes)
      VALUES($1,$2,$2,0,$2,'active','pending',$3,$3,$4,'اشتراك من تاريخ الإضافة دون مطالبات عن الفترة السابقة')`,[personId,SUBSCRIPTION_POLICY.MONTHLY_FEE,row.added_on,actorId]);
  }
  if (eligible && !input.existing_member_id) { await syncSubscriptionSinceAddition((text, params) => client.query(text, params), personId); }
  const parentNode=(await client.query('SELECT generation_level FROM family_tree_people WHERE id=$1',[anchor.id])).rows[0];
  await client.query(`INSERT INTO family_tree_people(id,member_id,full_name,given_name,gender,date_of_birth,family_branch_id,parent_member_id,spouse_id,generation_level,source_request_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[personId,memberId,parts.join(' '),parts[0],gender,v.dob,wife?null:anchor.family_branch_id,wife?null:anchor.id,wife?anchor.id:null,wife?0:(parentNode?.generation_level||0)+1,row.id]);
  return {personId,memberId,anchorId:anchor.id,anchorRole:wife?'husband':anchor.gender==='female'?'mother':'father'};
}
export function reviewFamilyAddition(id,actorId,input) {
  requireId(id);requireId(actorId);
  if(!['approve','reject'].includes(input?.decision)) { fail('اختر الموافقة أو الرفض'); }
  const note=typeof input.note==='string'?input.note.trim().slice(0,1000):'';
  if(input.decision==='reject' && !note) { fail('اكتب سبب رفض الطلب'); }
  return transaction(async client=>{
    await client.query('SELECT pg_advisory_xact_lock(20261002)');
    const row=(await client.query('SELECT * FROM family_tree_addition_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!row) { fail('الطلب غير موجود',404); } if(row.status!=='pending') { fail('تمت مراجعة هذا الطلب بالفعل',409); }
    let target={personId:null,memberId:null,anchorId:null,anchorRole:null},parts=null;
    if(input.decision==='approve') {
      parts=validateNameParts(input.name_parts||row.name_parts);
      target=row.relation_type==='lineage'?await approveLineage(client,row,parts):await approveRelative(client,row,parts,input,actorId);
    }
    const status=input.decision==='approve'?'approved':'rejected';
    const result=(await client.query(`UPDATE family_tree_addition_requests SET status=$2,reviewed_by=$3,reviewed_at=NOW(),review_note=$4,
      reviewed_name_parts=$5::jsonb,approved_person_id=$6,approved_member_id=$7,anchor_member_id=$8,anchor_role=$9,updated_at=NOW() WHERE id=$1 RETURNING *`,[id,status,actorId,note,JSON.stringify(parts),target.personId,target.memberId,target.anchorId,target.anchorRole])).rows[0];
    await client.query(`INSERT INTO family_tree_addition_history(request_id,actor_id,action,details) VALUES($1,$2,$3,$4::jsonb)`,[id,actorId,status,JSON.stringify({...target,name_parts:parts,note})]);return result;
  }).then(result=>{ void notifyFamilyAdditionReviewed(result); return result; });
}
const RELATION_LABELS={lineage:'تسلسل النسب',son:'إضافة ابن',daughter:'إضافة ابنة',wife:'إضافة زوجة'};
// Runs only after the review commits; a notification failure never undoes the review.
export async function notifyFamilyAdditionReviewed(row) {
  try {
    if(!row?.requester_member_id || !['approved','rejected'].includes(row.status)) { return; }
    const { createMemberNotification } = await import('./notificationService.js');
    const label=RELATION_LABELS[row.relation_type]||'إضافة إلى شجرة العائلة';
    const approved=row.status==='approved';
    const reason=String(row.review_note||'').replace(/\s+/g,' ').trim().slice(0,300);
    await createMemberNotification(row.requester_member_id,{
      title: approved?`تم اعتماد طلب ${label}`:`لم يتم اعتماد طلب ${label}`,
      body: approved
        ? `تمت الموافقة على طلبك (${row.full_name||label}) وتحديث شجرة العائلة.`
        : `نعتذر، لم تتم الموافقة على طلبك (${row.full_name||label}).${reason?` السبب: ${reason}`:''}`,
      type:'family_tree_addition_reviewed',
      priority:'normal',
      relatedId:row.id,
      relatedType:'family_tree_addition_request',
      actionUrl:'/family-tree',
      data:{status:row.status,relation_type:row.relation_type},
    });
  } catch {
    // Best-effort notice; the committed review stands on its own.
  }
}
export async function getMyApprovedFamily(actorId) {
  requireId(actorId);
  const active='is_active=true AND deleted_at IS NULL';
  const children=(await query(`SELECT id,full_name,full_name_ar,gender FROM family_tree_directory WHERE parent_member_id=$1 AND ${active} ORDER BY created_at,id`,[actorId])).rows;
  const spouses=(await query(`SELECT id,full_name,full_name_ar,gender FROM family_tree_directory WHERE ${active} AND (spouse_id=$1 OR id=(SELECT spouse_id FROM family_tree_directory WHERE id=$1)) ORDER BY created_at,id`,[actorId])).rows;
  const ancestors=(await query(`WITH RECURSIVE chain AS (
    SELECT m.id,m.full_name,m.full_name_ar,m.gender,m.parent_member_id,ARRAY[m.id] path,1 depth FROM family_tree_directory m WHERE m.id=(SELECT parent_member_id FROM family_tree_directory WHERE id=$1) AND m.is_active=true
    UNION ALL SELECT m.id,m.full_name,m.full_name_ar,m.gender,m.parent_member_id,c.path||m.id,c.depth+1 FROM family_tree_directory m JOIN chain c ON m.id=c.parent_member_id WHERE m.is_active=true AND NOT m.id=ANY(c.path) AND c.depth<64)
    SELECT id,full_name,full_name_ar,gender FROM chain ORDER BY depth`,[actorId])).rows;
  const lineage=(await query(`SELECT status FROM family_tree_addition_requests WHERE requester_member_id=$1 AND relation_type='lineage' ORDER BY created_at DESC LIMIT 1`,[actorId])).rows[0];
  const self=(await query('SELECT given_name FROM family_tree_people WHERE member_id=$1',[actorId])).rows[0];
  return {children,spouses,ancestors,self_name:self?.given_name||null,lineage_status:lineage?.status||'not_submitted',can_add_relatives:lineage?.status==='approved'};
}
