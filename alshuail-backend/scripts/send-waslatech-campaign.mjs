// Run with node --env-file=/etc/alshuail/backend.env scripts/send-waslatech-campaign.mjs
//   --message-file /private/message.txt --journal /private/campaign.jsonl [--execute]
// A journal is permanently bound to one message. Unknown attempts are never retried.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { normalizeWhatsAppPhone, sendWhatsAppMessage } from '../src/services/waslatechService.js';
const args=process.argv.slice(2);
const arg=(name)=>args[args.indexOf(name)+1];
if(!args.includes('--message-file') || !args.includes('--journal')) throw new Error('message-file and journal are required');
const message=fs.readFileSync(arg('--message-file'),'utf8').trim();
if(!message) throw new Error('Empty campaign');
const hash=createHash('sha256').update(message).digest('hex');
const journal=arg('--journal');
const execute=args.includes('--execute');
const limit=args.includes('--limit') ? Number(arg('--limit')) : Infinity;
if(!(limit>0)) throw new Error('limit must be positive');
const pool=new pg.Pool(process.env.DATABASE_URL ? {connectionString:process.env.DATABASE_URL} : {host:process.env.DB_HOST||'localhost',port:Number(process.env.DB_PORT||5432),database:process.env.DB_NAME||'alshuail_db',user:process.env.DB_USER||'alshuail',password:process.env.DB_PASSWORD});
let lock;
try {
 if(execute) lock=fs.openSync(`${journal}.lock`,'wx',0o600);
 const prior=fs.existsSync(journal)?fs.readFileSync(journal,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[];
 if(prior.some(x=>x.hash!==hash)) throw new Error('Journal belongs to another message');
 const attempted=new Set(prior.filter(x=>x.phone).map(x=>x.phone));
 const {rows}=await pool.query(`SELECT m.id, m.phone, m.whatsapp_number,
   (p.enable_whatsapp IS FALSE OR p.general_announcements IS FALSE) AS opted_out
   FROM members m LEFT JOIN user_notification_preferences p ON p.member_id=m.id
   WHERE m.deleted_at IS NULL AND m.is_deceased IS NOT TRUE ORDER BY m.id`);
 const recipients=new Map(); const counts={members:rows.length,optedOut:0,invalid:0,duplicates:0,alreadyAttempted:0,queued:0,failed:0,unknown:0};
 for(const row of rows){
  if(row.opted_out){counts.optedOut++;continue;}
  let phone;
  for(const candidate of [row.whatsapp_number,row.phone]){try{phone=normalizeWhatsAppPhone(candidate);break;}catch{/* not a valid number: try the next one */}}
  if(!phone){counts.invalid++;continue;}
  if(recipients.has(phone)){counts.duplicates++;continue;}
  recipients.set(phone,row.id);
 }
 console.log(JSON.stringify({event:'prepared',...counts,uniqueRecipients:recipients.size,execute,hash}));
 if(execute){
  const fd=fs.openSync(journal,'a',0o600);
  const record=(data)=>{fs.writeSync(fd,JSON.stringify({at:new Date().toISOString(),hash,...data})+'\n');fs.fsyncSync(fd);};
  try{
   record({event:'campaign',...counts,uniqueRecipients:recipients.size});
   for(const [phone,memberId] of recipients){
    if(counts.queued>=limit) break;
    if(attempted.has(phone)){counts.alreadyAttempted++;continue;}
    record({event:'attempt',phone,memberId});
    const result=await sendWhatsAppMessage(phone,message);
    record({event:'result',phone,memberId,...result});
    if(result.success) counts.queued++; else if(result.status==='unknown') counts.unknown++; else counts.failed++;
    if(!result.success){console.log(JSON.stringify({event:'stopped',...counts,error:result.error}));break;}
    if(counts.queued%25===0) console.log(JSON.stringify({event:'progress',...counts}));
    await new Promise(resolve=>setTimeout(resolve,250));
   }
  }finally{fs.closeSync(fd);}
 }
 console.log(JSON.stringify({event:'finished',...counts,uniqueRecipients:recipients.size}));
}finally{
 await pool.end();
 if(lock!==undefined){fs.closeSync(lock);fs.unlinkSync(`${journal}.lock`);}
}
