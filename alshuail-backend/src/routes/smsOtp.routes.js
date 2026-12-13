import express from 'express';
import {
  requestLoginOtp,
  verifyLoginOtp,
} from '../controllers/smsOtpAuthController.js';

const router = express.Router();

// Canonical additive iOS SMS OTP endpoints. Legacy WhatsApp/password OTP paths
// remain available during migration and are not rewritten by this router.
router.post('/request', requestLoginOtp);
router.post('/resend', requestLoginOtp);
router.post('/verify', verifyLoginOtp);

export default router;
