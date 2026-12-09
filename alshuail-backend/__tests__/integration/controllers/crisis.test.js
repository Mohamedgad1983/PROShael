/**
 * Crisis Controller Integration Tests
 * Phase 6 Step 1: Complete test coverage for crisis management
 *
 * Coverage:
 * - GET /api/crisis/dashboard (1 test - authenticated admin boundary)
 * - POST /api/crisis/update-balance (1 test - authenticated financial boundary)
 *
 * Total: 2 integration tests
 */

import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import express from 'express';
import crisisRoutes from '../../../src/routes/crisis.js';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

// Create Express app for testing
const app = express();
app.use(express.json());
app.use('/api/crisis', crisisRoutes);

// ========================================
// CRISIS CONTROLLER TESTS (2)
// ========================================

describe('Crisis Controller Integration Tests', () => {

  describe('GET /api/crisis/dashboard - Get Crisis Dashboard', () => {
    it('should reject unauthenticated dashboard access', async () => {
      const response = await request(app)
        .get('/api/crisis/dashboard');

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });
  });

  describe('POST /api/crisis/update-balance - Update Member Balance', () => {
    it('should reject an unauthenticated balance mutation before controller access', async () => {
      const response = await request(app)
        .post('/api/crisis/update-balance')
        .send({
          member_id: 'test-member-id',
          amount: 1000,
          transaction_type: 'payment'
        });

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });
  });
});
