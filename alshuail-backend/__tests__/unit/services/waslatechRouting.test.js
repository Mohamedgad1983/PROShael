import { jest, test, expect, beforeEach } from '@jest/globals';
const mockSelected=jest.fn();
const mockWasla=jest.fn();
const mockUltra=jest.fn();
const mockTwilio=jest.fn();
jest.unstable_mockModule('../../../src/services/waslatechService.js',()=>({isSelected:mockSelected,sendWhatsAppMessage:mockWasla}));
jest.unstable_mockModule('../../../src/services/ultramsgService.js',()=>({sendWhatsAppMessage:mockUltra}));
jest.unstable_mockModule('../../../src/services/twilioService.js',()=>({sendWhatsAppMessage:mockTwilio}));
jest.unstable_mockModule('../../../src/services/firebaseService.js',()=>({}));
jest.unstable_mockModule('../../../src/services/database.js',()=>({query:jest.fn()}));
jest.unstable_mockModule('../../../src/utils/logger.js',()=>({log:{info:jest.fn(),error:jest.fn(),warn:jest.fn()}}));
const {sendWhatsAppNotification}=await import('../../../src/services/notificationService.js');
beforeEach(()=>jest.clearAllMocks());
test('selected WaslaTech reports provider queue acceptance',async()=>{
 mockSelected.mockReturnValue(true); mockWasla.mockResolvedValue({success:true,status:'queued',messageId:'q1',provider:'waslatech'});
 expect(await sendWhatsAppNotification('966500000000','رسالة')).toMatchObject({success:true,status:'queued',provider:'waslatech',channel:'whatsapp'});
 expect(mockUltra).not.toHaveBeenCalled(); expect(mockTwilio).not.toHaveBeenCalled();
});
test('ambiguous WaslaTech send never falls back to another provider',async()=>{
 mockSelected.mockReturnValue(true); mockWasla.mockResolvedValue({success:false,status:'unknown',error:'timeout'});
 expect(await sendWhatsAppNotification('966500000000','رسالة')).toMatchObject({success:false,status:'unknown'});
 expect(mockUltra).not.toHaveBeenCalled(); expect(mockTwilio).not.toHaveBeenCalled();
});
test('unselected WaslaTech preserves the existing provider path',async()=>{
 mockSelected.mockReturnValue(false);mockUltra.mockResolvedValue({success:true,status:'sent',messageId:'u1'});
 expect(await sendWhatsAppNotification('966500000000','رسالة')).toMatchObject({success:true,provider:'ultramsg'});
 expect(mockWasla).not.toHaveBeenCalled();expect(mockTwilio).not.toHaveBeenCalled();
});
