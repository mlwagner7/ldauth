/** Authorization roles stored in Redis and copied onto the Firebase ID token as the `role` claim. */
export const accountRoles = ['user', 'admin'] as const;
export type AccountRole = (typeof accountRoles)[number];

/** Approval states. Role and status are independent. */
export const accountStatuses = ['pending', 'active', 'denied'] as const;
export type AccountStatus = (typeof accountStatuses)[number];

/** Distinguishes a real recovery address from a generated internal identity. */
export const emailKinds = ['real', 'synthetic'] as const;
export type EmailKind = (typeof emailKinds)[number];

/**
 * Application user stored in Redis.
 * The email field holds either a real recovery address or the synthetic Firebase identity.
 * Passwords are never part of this record.
 */
export type UserRecord = {
  id: string;
  firebaseUid: string;
  username: string;
  normalizedUsername: string;
  email: string;
  emailKind: EmailKind;
  role: AccountRole;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

/**
 * Client representation of a user.
 * Synthetic email addresses are omitted. `recoveryAvailable` tells the caller whether password reset can be used.
 */
export type PublicUser = {
  id: string;
  username: string;
  role: AccountRole;
  status: AccountStatus;
  email: string | null;
  recoveryAvailable: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

/**
 * Removes internal identity details before a user record leaves the service.
 *
 * @param user Redis user record.
 * @returns Public user fields.
 */
export function toPublicUser(user: UserRecord): PublicUser {
  const realEmail = user.emailKind === 'real';

  return {
    id: user.id,
    username: user.username,
    role: user.role,
    status: user.status,
    email: realEmail ? user.email : null,
    recoveryAvailable: realEmail,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
