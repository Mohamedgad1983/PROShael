import { describe, expect, test } from '@jest/globals';
import { config } from '../../../src/config/env.js';

describe('debug endpoint configuration', () => {
  test('exposes only the non-production enable switch', () => {
    expect(config.debug).toEqual({
      enabled: expect.any(Boolean)
    });
    expect(config.debug).not.toHaveProperty('token');
  });
});
