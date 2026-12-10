import { describe, expect, test } from '@jest/globals';
import { resolveMemberProfileImage } from '../../../src/utils/memberProfileImage.js';

describe('resolveMemberProfileImage', () => {
  test('returns the durable profile_image_url saved by mobile uploads', () => {
    expect(resolveMemberProfileImage({
      profile_image_url: '/api/uploads/member-documents/11111111-1111-4111-8111-111111111111/member-photos/photo.jpg',
    })).toBe('/api/uploads/member-documents/11111111-1111-4111-8111-111111111111/member-photos/photo.jpg');
  });

  test('trims surrounding whitespace', () => {
    expect(resolveMemberProfileImage({ profile_image_url: '  /api/uploads/p.jpg  ' })).toBe('/api/uploads/p.jpg');
  });

  test('rejects empty and missing values', () => {
    expect(resolveMemberProfileImage({ profile_image_url: '   ' })).toBeNull();
    expect(resolveMemberProfileImage({ profile_image_url: '' })).toBeNull();
    expect(resolveMemberProfileImage({})).toBeNull();
    expect(resolveMemberProfileImage(null)).toBeNull();
  });

  test('never reads the non-existent photo_url column', () => {
    expect(resolveMemberProfileImage({ photo_url: '/legacy.jpg' })).toBeNull();
  });
});
