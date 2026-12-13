import assert from 'node:assert/strict';
const url=new URL(process.env.DATABASE_URL||'');
assert(['127.0.0.1','localhost'].includes(url.hostname)&&url.pathname.startsWith('/codex_family_tree_'));
process.env.CSRF_SECRET='local-isolation-csrf';process.env.NODE_ENV='test';process.env.JWT_SECRET='local-isolation-test';
const {query,pool}=await import('../../src/services/database.js');
const tree=await import('../../src/controllers/family-tree.controller.js');
const subs=await import('../../src/controllers/subscriptionController.js');
const members=await import('../../src/controllers/membersController.js');
let passed=0;const check=(label,ok)=>{assert(ok,label);console.log('PASS',++passed,label);};
const run=async(handler,req)=>{let body,code=200;await handler(req,{status(n){code=n;return this;},json(b){body=b;return this;}});return{code,body};};
try {
 const people=(await query('SELECT id FROM family_tree_people WHERE member_id IS NULL')).rows;assert(people.length>0);
 const ids=new Set(people.map(p=>p.id));
 const tally=(await query("SELECT count(*)::int total,count(*) FILTER(WHERE is_active=true AND membership_status='active')::int active FROM members WHERE deleted_at IS NULL")).rows[0];
 const stats=await run(tree.getTreeStats,{});check('tree stats count only fund members',stats.code===200&&stats.body.data.totalMembers===tally.total&&stats.body.data.activeMembers===tally.active);
 const full=await run(tree.getFullTree,{query:{}});check('full tree separates member count from people count',full.code===200&&full.body.data.total_members===tally.active&&full.body.data.total_tree_people>tally.active);
 const list=await run(members.getAllMembers,{query:{limit:1000}});check('member report excludes tree-only identities',list.code===200&&list.body.data.every(p=>!ids.has(p.id)));
 const subscriptions=await run(subs.getAllSubscriptions,{query:{limit:50}});check('subscription report excludes tree-only identities',subscriptions.code===200&&subscriptions.body.subscriptions.every(s=>!ids.has(s.member_id)));
 const overdue=await run(subs.getOverdueMembers,{query:{}});check('overdue report excludes tree-only identities',overdue.code===200&&overdue.body.overdue_members.every(s=>!ids.has(s.member_id)));
 const prior=Number((await query('SELECT count(*) FROM subscriptions')).rows[0].count);
 for(const p of people){const r=await run(subs.getMemberSubscription,{user:{id:p.id}});check('tree-only subscription lookup rejected',r.code===404);}
 check('subscription lookups created no dues',Number((await query('SELECT count(*) FROM subscriptions')).rows[0].count)===prior);
 await assert.rejects(query('INSERT INTO subscriptions(member_id,amount) VALUES($1,50)',[people[0].id]),e=>e.code==='23503');check('database rejects subscription for tree-only identity',true);
 console.log(JSON.stringify({passed,treeOnly:people.length}));
}finally{await pool.end();}
