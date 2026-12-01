import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { AccountRole, UserRecord } from '../models/user';

/**
 * Authorization decisions that do not belong in a controller.
 * Redis is the source of role and status for this API. The role claim on an ID token is a copy for other callers.
 */
export class AuthorizationService {
  /**
   * Rejects accounts that are not allowed to use authenticated functionality.
   *
   * @param user Application user loaded from Redis.
   * @throws ApplicationError 403 when the account is pending or denied.
   */
  assertActive(user: UserRecord): void {
    if (user.status === 'active') {
      return;
    }

    if (user.status === 'pending') {
      throw new ApplicationError(
        403,
        ErrorCodes.accountPending,
        'This account is waiting for administrator approval.',
      );
    }

    throw new ApplicationError(
      403,
      ErrorCodes.accountDenied,
      'This account is not allowed to access the application.',
    );
  }

  /**
   * Rejects a user who does not have the required role.
   * The caller must already have confirmed the account is active.
   *
   * @param user Application user loaded from Redis.
   * @param role Role required by the operation.
   * @throws ApplicationError 403 when the role does not match.
   */
  assertRole(user: UserRecord, role: AccountRole): void {
    this.assertActive(user);

    if (user.role !== role) {
      throw new ApplicationError(
        403,
        ErrorCodes.forbidden,
        'You do not have permission to perform this action.',
      );
    }
  }
}
