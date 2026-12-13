import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhatsAppPhone, sendWhatsAppMessage, isSelected } from '../../src/services/waslatechService.js';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.WASLATECH_DEVICE_ID; delete process.env.WASLATECH_API_SECRET; delete process.env.WHATSAPP_NOTIFICATION_PROVIDER; });
const configure = () => { process.env.WASLATECH_DEVICE_ID = 'test-device'; process.env.WASLATECH_API_SECRET = 'test-secret'; };
test('normalizes Saudi, Kuwait and international numbers; rejects malformed input', () => {
  for (const [input, expected] of [['0501234567','966501234567'],['+965 5123-4567','96551234567'],['00966501234567','966501234567'],['51234567','96551234567']]) assert.equal(normalizeWhatsAppPhone(input),expected);
  for (const input of [null,'','123','abc966501234567','966501234567@g.us']) assert.throws(() => normalizeWhatsAppPhone(input));
});
test('requires explicit provider selection', () => { assert.equal(isSelected(),false); process.env.WHATSAPP_NOTIFICATION_PROVIDER='waslatech'; assert.equal(isSelected(),true); });
test('missing configuration makes no request', async () => { globalThis.fetch=()=>assert.fail('network called'); assert.equal((await sendWhatsAppMessage('0501234567','hello')).success,false); });
test('validates message and recipient before transmission', async () => { configure(); globalThis.fetch=()=>assert.fail('network called'); assert.equal((await sendWhatsAppMessage('bad','hello')).success,false); assert.equal((await sendWhatsAppMessage('0501234567',' ')).success,false); });
test('sends exact Arabic text and Basic auth; reports queued not delivered', async () => {
  configure(); globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://api.waslatech.io/devices/test-device/messages/text');
    assert.equal(options.headers.Authorization,`Basic ${Buffer.from('test-device:test-secret').toString('base64')}`);
    assert.deepEqual(JSON.parse(options.body),{to:'966501234567@c.us',text:'مبادرة فرجت:\nhttps://api.alshailfund.com/i/frjt',preview:false,compose:false});
    assert.equal(options.redirect,'error'); assert.ok(options.signal);
    return new Response(JSON.stringify({QId:'queue-1'}),{status:200});
  };
  assert.deepEqual(await sendWhatsAppMessage('0501234567','مبادرة فرجت:\nhttps://api.alshailfund.com/i/frjt'),{success:true,messageId:'queue-1',status:'queued',provider:'waslatech'});
});
test('HTTP rejection cannot look successful or expose response secrets', async () => {
 configure(); globalThis.fetch=async()=>new Response(JSON.stringify({QId:'wrong',message:'test-secret'}),{status:401});
 const r=await sendWhatsAppMessage('0501234567','hello'); assert.equal(r.success,false); assert.equal(r.status,'failed'); assert.ok(!JSON.stringify(r).includes('test-secret'));
});
test('missing queue ID is ambiguous, not success', async () => { configure(); globalThis.fetch=async()=>new Response('{}',{status:200}); assert.equal((await sendWhatsAppMessage('0501234567','hello')).status,'unknown'); });
test('network failure is not retried and reports unknown outcome', async () => { configure(); let calls=0; globalThis.fetch=async()=>{calls++;throw new Error('test-secret');}; const r=await sendWhatsAppMessage('0501234567','hello'); assert.equal(r.status,'unknown'); assert.equal(calls,1); assert.ok(!r.error.includes('test-secret')); });
test('accepts the live API camelCase queue ID', async () => { configure(); globalThis.fetch=async()=>new Response(JSON.stringify({jobId:'job-1',qId:'queue-live'}),{status:200}); assert.deepEqual(await sendWhatsAppMessage('0501234567','hello'),{success:true,messageId:'queue-live',status:'queued',provider:'waslatech'}); });
