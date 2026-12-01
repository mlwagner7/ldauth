import type { Logger } from 'pino';

import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { IdentityProvider, UserStore } from './contracts';
import { isPlausibleEmail, normalizeEmail } from '../utilities/email';
import { normalizeUsername } from '../utilities/username';
import type { RequestContext } from './user-service';

/**
 * Password recovery and verification-email requests.
 * Responses stay generic so the caller cannot learn whether an account or mailbox exists.
 */
export class PasswordResetService {
  /**
   * @param users Redis user store.
   * @param firebase Firebase identity adapter.
   * @param logger Structured logger.
   */
  constructor(
    private readonly users: UserStore,
    private readonly firebase: IdentityProvider,
    private readonly logger: Logger,
  ) {}

  /**
   * Starts Firebase password recovery when the identifier belongs to an account with a real email address.
   * Synthetic accounts and unknown identifiers produce the same successful return and send nothing.
   *
   * @param identifier Username or email address.
   * @param context Correlation data for logs.
   */
  async requestPasswordReset(identifier: string, context: RequestContext): Promise<void> {
    const user = identifier.includes('@')
      ? isPlausibleEmail(normalizeEmail(identifier))
        ? await this.users.findByEmail(normalizeEmail(identifier))
        : null
      : await this.users.findByNormalizedUsername(normalizeUsername(identifier));

    if (!user || user.emailKind !== 'real') {
      this.logger.info(
        { event: 'password_reset_skipped', requestId: context.requestId },
        'password reset was not sent',
      );
      return;
    }

    try {
      const result = await this.firebase.sendPasswordReset(user.email);
      if (result === 'not_found') {
        this.logger.info(
          {
            event: 'password_reset_skipped',
            requestId: context.requestId,
            reason: 'identity_not_found',
          },
          'password reset was not sent',
        );
        return;
      }

      this.logger.info(
        { event: 'password_reset_requested', requestId: context.requestId, userId: user.id },
        'password reset requested',
      );
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode === 429) {
        throw error;
      }

      this.logger.error(
        {
          event: 'password_reset_failed',
          requestId: context.requestId,
          userId: user.id,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'password reset was not sent',
      );
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'Password recovery is unavailable.',
      );
    }
  }

  /**
   * Sends another address-verification email when the username and password match a real account.
   * Invalid credentials, unknown users, and synthetic accounts all return without an error.
   *
   * @param input Username and current password.
   * @param context Correlation data for logs.
   */
  async resendVerification(
    input: { username: string; password: string },
    context: RequestContext,
  ): Promise<void> {
    const user = await this.users.findByNormalizedUsername(normalizeUsername(input.username));
    if (!user || user.emailKind !== 'real') {
      this.logger.info(
        { event: 'verification_resend_skipped', requestId: context.requestId },
        'verification email was not sent',
      );
      return;
    }

    const identity = await this.firebase.getIdentity(user.firebaseUid);
    if (identity?.emailVerified) {
      await this.users.updateEmailVerified({
        userId: user.id,
        emailVerified: true,
        updatedAt: new Date().toISOString(),
      });
      return;
    }

    const result = await this.firebase.sendEmailVerification(user.email, input.password);
    this.logger.info(
      {
        event: 'verification_resend_completed',
        requestId: context.requestId,
        userId: user.id,
        sent: result === 'sent',
      },
      'verification resend completed',
    );
  }
}
