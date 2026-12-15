/**
 * Safe image URL helpers for judges and courthouses.
 *
 * Wikimedia Commons thumbnail URLs (`upload.wikimedia.org`) return HTTP 403/429
 * HTML error pages to browser hotlinks without a Wikimedia User-Agent, which
 * Chrome rejects with `net::ERR_BLOCKED_BY_ORB`, leaving broken portrait slots
 * on fixture judges and courthouses.
 *
 * Replacing those URLs here guarantees both already-seeded databases and fresh
 * seeds always serve loadable images.
 */

const BLOCKED_IMAGE_HOST = /^https?:\/\/upload\.wikimedia\.org\//i

export function judgeAvatarUrl(name?: string | null): string {
  const clean = String(name ?? 'Judge')
    .replace(/^Hon\.\s*/i, '')
    .replace(/\s+(?:Jr\.|Sr\.|III|II)$/i, '')
    .trim() || 'Judge'
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(clean)}&size=256&background=1f2937&color=ffffff&bold=true`
}

export function safeJudgeImageUrl(url?: string | null, name?: string | null): string {
  const trimmed = typeof url === 'string' ? url.trim() : ''
  if (!trimmed || BLOCKED_IMAGE_HOST.test(trimmed))
    return judgeAvatarUrl(name)
  return trimmed
}

export function safeCourtImageUrl(url?: string | null): string | null {
  const trimmed = typeof url === 'string' ? url.trim() : ''
  if (!trimmed)
    return null
  if (BLOCKED_IMAGE_HOST.test(trimmed))
    return '/images/placeholders/court.svg'
  return trimmed
}
