import { timingSafeEqual } from 'node:crypto';

/**
 * Compares two secrets without returning early on the first differing byte when their lengths match.
 * Different lengths still return false. A same-length dummy comparison keeps that branch from being a trivial prefix check.
 *
 * @param actual Value supplied by the caller.
 * @param expected Value configured on the server.
 * @returns True only when both strings contain the same bytes.
 */
export function safeEqual(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);

  if (actualBytes.length !== expectedBytes.length) {
    timingSafeEqual(actualBytes, actualBytes);
    return false;
  }

  return timingSafeEqual(actualBytes, expectedBytes);
}
