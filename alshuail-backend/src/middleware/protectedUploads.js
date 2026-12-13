import path from 'node:path';

const MAX_DECODE_PASSES = 4;
const PUBLIC_MEMBER_IMAGE_CATEGORIES = new Set(['avatars', 'member-photos']);
const PUBLIC_MEMBER_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const notFound = (res) => res.status(404).json({
  success: false,
  error: 'Not found'
});

/**
 * Decode and canonicalize a path exactly as a security boundary requires.
 * Repeated decoding catches double-encoded protected prefixes. Dot segments,
 * backslashes, NUL bytes, malformed encodings, and excessive encoding depth
 * fail closed instead of being handed to express.static/send for re-decoding.
 */
export const canonicalizeUploadPath = (requestPath) => {
  if (typeof requestPath !== 'string' || !requestPath.startsWith('/')) {
    return null;
  }

  let decoded = requestPath;
  try {
    for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) {
        break;
      }
      decoded = next;
    }

    // If another pass would still change the path, the encoding is deliberately
    // ambiguous. Never let a downstream static handler interpret it differently.
    if (decodeURIComponent(decoded) !== decoded) {
      return null;
    }
  } catch {
    return null;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }

  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return null;
  }

  const canonicalPath = path.posix.normalize(decoded);
  if (canonicalPath !== decoded) {
    return null;
  }

  return canonicalPath;
};

const isCanonicalPublicMemberImage = (rawPath, canonicalPath) => {
  // Upload-generated image paths contain only sanitized ASCII characters. Do
  // not permit alternate encoded representations of an otherwise-public path.
  if (rawPath !== canonicalPath) {
    return false;
  }

  const segments = canonicalPath.split('/').filter(Boolean);
  if (segments.length !== 4 || segments[0] !== 'member-documents') {
    return false;
  }

  const [bucket, ownerId, category, filename] = segments;
  if (
    bucket !== 'member-documents' ||
    !ownerId ||
    !filename ||
    !PUBLIC_MEMBER_IMAGE_CATEGORIES.has(category)
  ) {
    return false;
  }

  return PUBLIC_MEMBER_IMAGE_EXTENSIONS.has(path.posix.extname(filename).toLowerCase());
};

/**
 * Keep sensitive member documents outside both static aliases. Ownership is
 * checked before the application issues a short-lived signed document URL;
 * direct static access remains forbidden even to an authenticated owner.
 * Only server-created public profile-image categories retain static access.
 */
export const protectMemberDocumentStatic = (req, res, next) => {
  const canonicalPath = canonicalizeUploadPath(req.path);
  if (!canonicalPath) {
    return notFound(res);
  }

  const segments = canonicalPath.split('/').filter(Boolean);
  if (segments[0] !== 'member-documents') {
    return next();
  }

  if (isCanonicalPublicMemberImage(req.path, canonicalPath)) {
    return next();
  }

  return notFound(res);
};
