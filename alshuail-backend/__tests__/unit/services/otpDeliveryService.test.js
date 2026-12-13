import { jest,test,expect,afterEach } from '@jest/globals';
const send=jest.fn();
const getState=jest.fn().mockResolvedValue({ready:true,queued:0,max_delay_ms:10000});
jest.unstable_mockModule('../../../src/config/env.js',()=>({config:{sms:{supportedCountries:['SA']}}}));
jest.unstable_mockModule('../../../src/services/rolloutReadiness.js',()=>({getOtpOverSmsReadiness:()=>({ready:false})}));
jest.unstable_mockModule('../../../src/services/smsProviderService.js',()=>({buildOtpSmsMessage:()=> 'رمز التحقق 123456',isSmsProviderAdapterReady:()=>true,sendOtpSms:send}));
jest.unstable_mockModule('../../../src/services/waslatechService.js',()=>({isSelected:()=>true,sendWhatsAppMessage:send,getDeliveryState:getState}));
jest.unstable_mockModule('../../../src/services/ultramsgService.js',()=>({isConfigured:()=>false,sendWhatsAppMessage:jest.fn()}));
const {deliverOtp,getOtpDeliveryReadiness,otpSupportedCountries}=await import('../../../src/services/otpDeliveryService.js');
const saved={...process.env};
afterEach(()=>{for(const key of ['OTP_DELIVERY_CHANNEL','WASLATECH_DEVICE_ID','WASLATECH_API_SECRET']){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}jest.clearAllMocks();});
test('WhatsApp OTP requires provider credentials and the persistent challenge store',()=>{
 process.env.OTP_DELIVERY_CHANNEL='whatsapp';delete process.env.WASLATECH_DEVICE_ID;
 expect(getOtpDeliveryReadiness({challengeStoreReady:true}).ready).toBe(false);
 process.env.WASLATECH_DEVICE_ID='test-device';process.env.WASLATECH_API_SECRET='test-secret';
 expect(getOtpDeliveryReadiness({challengeStoreReady:false}).ready).toBe(false);
 expect(getOtpDeliveryReadiness({challengeStoreReady:true}).ready).toBe(true);
 expect(otpSupportedCountries()).toEqual(['SA','KW']);
});
test('WhatsApp OTP sends immediately without using a bulk queue',async()=>{
 process.env.OTP_DELIVERY_CHANNEL='whatsapp';process.env.WASLATECH_DEVICE_ID='test-device';process.env.WASLATECH_API_SECRET='test-secret';
 send.mockResolvedValue({success:true});
 expect(await deliverOtp({phoneE164:'+96550000000',code:'123456'})).toEqual({success:true});
 expect(send).toHaveBeenCalledWith('+96550000000','رمز التحقق 123456');
});
test.each([{ready:false,queued:0,max_delay_ms:10000},{ready:true,queued:281,max_delay_ms:10000}])('never queues an OTP that cannot arrive within its lifetime: %j',async(state)=>{
 process.env.OTP_DELIVERY_CHANNEL='whatsapp';process.env.WASLATECH_DEVICE_ID='test-device';process.env.WASLATECH_API_SECRET='test-secret';
 getState.mockResolvedValueOnce(state);
 expect(await deliverOtp({phoneE164:'+96550000000',code:'123456',expiresInSeconds:300})).toMatchObject({success:false,errorCode:'OTP_WHATSAPP_NOT_READY'});
 expect(send).not.toHaveBeenCalled();
});
