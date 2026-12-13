import { test, expect, jest, afterEach } from '@jest/globals';
import {getMessageDeliveryStatus} from '../../../src/services/waslatechService.js';
const env={...process.env};
afterEach(()=>{for(const k of ['WASLATECH_DEVICE_ID','WASLATECH_API_SECRET']) { if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k]; }});
async function read(data,status=200){process.env.WASLATECH_DEVICE_ID='fixture';process.env.WASLATECH_API_SECRET='fixture-secret';return getMessageDeliveryStatus({phone:'+96550000000',messageId:'target'},{fetchImpl:jest.fn().mockResolvedValue(new Response(JSON.stringify(data),{status}))});}
test.each(['sent','failed','pending'])('matches exact queue ID: %s',async status=>{expect(await read({messages:[{qId:'other',status:'sent'},{qId:'target',status}]})).toEqual({status});});
test('supports documented case and gives errors precedence',async()=>{expect(await read({Messages:[{QId:'target',Status:'sent',Ack:'error'}]})).toEqual({status:'failed'});});
test('empty history proves neither success nor failure',async()=>{expect(await read({messages:[]})).toEqual({status:'unknown'});});
test('unrelated successful message cannot confirm OTP',async()=>{expect(await read({messages:[{qId:'other',status:'sent'}]})).toEqual({status:'unknown'});});
test('provider unavailable is unknown',async()=>{expect(await read({},503)).toEqual({status:'unknown'});});
