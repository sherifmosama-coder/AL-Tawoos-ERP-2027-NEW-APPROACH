/**
 * Security helper for validating user-supplied attachment URLs before rendering
 * inside a preview frame or popup window.
 */

const ALLOWED_DATA_PREFIXES = [
  'data:application/pdf;base64,',
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/jpg;base64,',
  'data:image/webp;base64,',
  'data:image/gif;base64,',
];

/**
 * Validates whether a URL is safe to load in an attachment preview iframe/popup.
 * Allows HTTPS URLs, same-origin blob: URLs, and explicit PDF/image base64 data URLs.
 */
export function isSafeAttachmentPreviewUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (ALLOWED_DATA_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
