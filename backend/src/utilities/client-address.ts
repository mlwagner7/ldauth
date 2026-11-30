import { createHash } from 'node:crypto';

import type { Request } from 'express';

/**
 * Returns a log-safe client address for rate-limit keys.
 * The value is taken from Express, which honors the trusted proxy setting.
 *
 * @param request HTTP request.
 * @returns A short address token.
 */
export function clientAddress(request: Request): string {
  const address = request.ip ?? 'unknown';
  const cleaned = address.replace(/[^a-zA-Z0-9:._-]/g, '').slice(0, 64);
  return cleaned || 'unknown';
}

/**
 * Hashes a rate-limit subject so the raw username is not used as a Redis key.
 *
 * @param value Username or other caller-supplied subject.
 * @returns Truncated SHA-256 hex digest.
 */
export function rateLimitSubject(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}
