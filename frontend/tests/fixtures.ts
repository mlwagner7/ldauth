import type { PublicUser } from '../src/models/user';

/**
 * Builds an application user for a portal test.
 *
 * @param overrides Fields that differ from the active example user.
 * @returns Public user record.
 */
export function sampleUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'user-1',
    username: 'ada.lovelace',
    role: 'user',
    status: 'active',
    email: 'ada@example.com',
    recoveryAvailable: true,
    emailVerified: true,
    createdAt: '2026-01-02T15:00:00.000Z',
    updatedAt: '2026-01-02T15:00:00.000Z',
    ...overrides,
  };
}
