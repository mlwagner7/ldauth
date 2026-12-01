import type { FirebaseIdentityProvider } from '../providers/firebase-identity-provider';
import type { UserRepository } from '../repositories/user-repository';

/**
 * Redis operations used by the application services.
 * The production implementation is {@link UserRepository}. Tests supply an in-memory fake with the same methods.
 */
export type UserStore = Pick<
  UserRepository,
  | 'reserveUsername'
  | 'markReservationFirebaseCreated'
  | 'releaseReservation'
  | 'completeRegistration'
  | 'findByNormalizedUsername'
  | 'findByFirebaseUid'
  | 'findByEmail'
  | 'findById'
  | 'listUsers'
  | 'changeRole'
  | 'changeStatus'
  | 'updateEmailVerified'
>;

/**
 * Firebase operations used by the application services.
 * The production implementation is {@link FirebaseIdentityProvider}.
 */
export type IdentityProvider = Pick<
  FirebaseIdentityProvider,
  | 'createIdentity'
  | 'getIdentity'
  | 'deleteIdentityIfSafe'
  | 'verifyPassword'
  | 'setRoleClaim'
  | 'exchangeRefreshToken'
  | 'verifyAccessToken'
  | 'revokeSessions'
  | 'sendPasswordReset'
  | 'sendEmailVerification'
>;
