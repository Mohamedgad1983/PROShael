import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const url=new URL(process.env.DATABASE_URL||'');
assert(['127.0.0.1','localhost'].includes(url.hostname)&&url.pathname==='/codex_family_tree_numbers_audit');
process.env.NODE_ENV='test';process.env.JWT_SECRET='local-number-tests';process.env.CSRF_SECRET='local-number-csrf';
globalThis.fetch=async()=>{throw Error('External calls forbidden');};
const {pool,query}=await import('../../src/services/database.js');
const controllers=await import('../../src/controllers/membersController.js');
let checks=0;
const check=(label,ok)=>{assert(ok,label);console.log('PASS',++checks,label);};
const insert=async(number=null)=> (await query("INSERT INTO members(id,full_name,membership_number) VALUES($1,'LOCAL NUMBER TEST',$2) RETURNING id,membership_number",[randomUUID(),number])).rows[0];
const run=async(handler,body)=>{let code=200,data;await handler({body},{status(n){code=n;return this;},json(v){data=v;return this;}});return {code,data};};
try {
 const concurrent=await Promise.all(Array.from({length:24},(_,i)=>insert(i%2?'SH-obsolete-client-value':null)));
 const numbers=concurrent.map(r=>Number(r.membership_number)).sort((a,b)=>a-b);
 check('24 concurrent inserts receive distinct consecutive numeric numbers',new Set(numbers).size===24&&numbers.every((n,i)=>n===10361+i));
 await assert.rejects(insert(String(numbers[0])),e=>e.code==='23505');check('duplicate explicit number rejected',true);
 await assert.rejects(query("UPDATE members SET membership_number='FT-bad' WHERE id=$1",[concurrent[0].id]),e=>e.code==='23514');check('invalid number updates rejected',true);
 await insert('11000');check('explicit imported number preserved',(await insert()).membership_number==='11001');
 const client=await pool.connect();
 await client.query('BEGIN');const before=(await client.query('SELECT last_number FROM member_number_counter')).rows[0].last_number;
 await client.query("INSERT INTO members(full_name) VALUES('LOCAL ROLLBACK TEST')");await client.query('ROLLBACK');client.release();
 check('failed transaction does not consume next number',(await query('SELECT last_number FROM member_number_counter')).rows[0].last_number===before);
 for(const [column,value] of [['membership_type','dependent'],['email','old@ancestor.alshuail.local'],['email','old@child.alshuail.local']]){
  await assert.rejects(query(`INSERT INTO members(full_name,${column}) VALUES('LOCAL TREE TEST',$1)`,[value]),e=>e.code==='23514');
  check(`legacy tree-only insertion blocked: ${column} ${value}`,true);
 }
 const created=await run(controllers.createMember,{full_name:'LOCAL API TEST',phone:'+96550000001',membership_number:'SH-12345678'});
 check('standard create ignores obsolete client number and returns allocated number',created.code===201&&/^[0-9]+$/.test(created.data.data.membership_number));
 const manual=await run(controllers.addMemberManually,{full_name:'LOCAL MANUAL TEST',phone:'+96550000002',membership_number:'FT-obsolete',send_registration_link:false});
 check('manual create returns sequential number',manual.code===201&&Number(manual.data.data.member.membership_number)===Number(created.data.data.membership_number)+1);
 const express=(await import('express')).default,request=(await import('supertest')).default,jwt=(await import('jsonwebtoken')).default;
 const router=(await import('../../src/routes/familyTree.js')).default;const app=express();app.use(express.json());app.use('/tree',router);
 const prior=Number((await query('SELECT count(*) FROM members')).rows[0].count);
 const blocked=await request(app).post('/tree/add-ancestor').set('Authorization',`Bearer ${jwt.sign({id:randomUUID(),role:'super_admin'},process.env.JWT_SECRET)}`).send({full_name:'جد',child_id:concurrent[0].id});
 check('retired ancestor endpoint cannot create memberships',blocked.status===410&&Number((await query('SELECT count(*) FROM members')).rows[0].count)===prior);
 console.log(JSON.stringify({passed:checks}));
}finally{await pool.end();}
