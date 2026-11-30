import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { AccountRole, AccountStatus, EmailKind, UserRecord } from '../models/user';
import { executeRedis, type AppRedisClient } from './redis-client';
import { RedisKeys } from './redis-keys';
import {
  changeRoleScript,
  changeStatusScript,
  completeRegistrationScript,
  markReservationScript,
  releaseReservationScript,
  reserveUsernameScript,
  updateEmailVerifiedScript,
} from './redis-scripts';

export type ReserveUsernameResult = 'ok' | 'username_taken' | 'reservation_held';

export type CompleteRegistrationResult =
  | 'ok'
  | 'reservation_missing'
  | 'reservation_mismatch'
  | 'username_taken'
  | 'firebase_taken'
  | 'email_taken'
  | 'admin_exists';

export type RoleChangeResult = 'ok' | 'unchanged' | 'not_found' | 'last_admin' | 'invalid_role';

export type StatusChangeResult = 'ok' | 'unchanged' | 'not_found' | 'last_admin' | 'invalid_status';

export type ReserveUsernameInput = {
  normalizedUsername: string;
  owner: string;
  userId: string;
};

export type CompleteRegistrationInput = {
  owner: string;
  userId: string;
  firebaseUid: string;
  username: string;
  normalizedUsername: string;
  email: string;
  emailKind: EmailKind;
  emailVerified: boolean;
  createdAt: string;
  initialAdmin: boolean;
};

/**
 * Redis persistence for application users, indexes, and the active-admin counter.
 * Business decisions such as whether a caller may register stay in the services.
 * Uniqueness and the last-admin invariant are enforced inside Lua scripts.
 */
export class UserRepository {
  private readonly keys: RedisKeys;

  /**
   * @param redis Shared Redis connection.
   * @param config Application configuration. Supplies the key prefix and command timeout.
   * @param logger Logger used when a stored record cannot be read safely.
   */
  constructor(
    private readonly redis: AppRedisClient,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {
    this.keys = new RedisKeys(config.redisKeyPrefix);
  }

  /**
   * Holds a username for this registration attempt.
   * The operation fails when the username is already assigned or another attempt holds it.
   *
   * @param input Reservation owner and the user id that will be written if registration completes.
   * @returns Whether the reservation was acquired.
   */
  async reserveUsername(input: ReserveUsernameInput): Promise<ReserveUsernameResult> {
    const value = `${input.owner}|${input.userId}|`;
    const result = await this.evalScript(reserveUsernameScript, {
      keys: [
        this.keys.reservation(input.normalizedUsername),
        this.keys.username(input.normalizedUsername),
      ],
      arguments: [value, String(this.config.registrationReservationTtlSeconds)],
    });

    return this.readReserveResult(result);
  }

  /**
   * Attaches the Firebase UID to the caller's reservation.
   * A lost reservation is reported and is not recreated.
   *
   * @param input Owner token and the UID returned by Firebase.
   * @returns True when the reservation still belonged to the caller and was updated.
   */
  async markReservationFirebaseCreated(input: {
    normalizedUsername: string;
    owner: string;
    firebaseUid: string;
  }): Promise<boolean> {
    const result = await this.evalScript(markReservationScript, {
      keys: [this.keys.reservation(input.normalizedUsername)],
      arguments: [
        input.owner,
        input.firebaseUid,
        String(this.config.registrationReservationTtlSeconds),
      ],
    });

    return result === 'ok';
  }

  /**
   * Releases a reservation owned by this attempt.
   * A missing reservation is not an error. A reservation owned by someone else is left alone.
   *
   * @param input Username and owner token.
   */
  async releaseReservation(input: { normalizedUsername: string; owner: string }): Promise<void> {
    await this.evalScript(releaseReservationScript, {
      keys: [this.keys.reservation(input.normalizedUsername)],
      arguments: [input.owner],
    });
  }

  /**
   * Writes the user hash and indexes after Firebase account creation.
   * The script rejects the write when the reservation owner does not match.
   * Ordinary registrations cannot persist any role other than user or any status other than pending.
   *
   * @param input Identity fields gathered by the registration service.
   * @returns The script result. `ok` means the user is durable and the reservation is gone.
   */
  async completeRegistration(
    input: CompleteRegistrationInput,
  ): Promise<CompleteRegistrationResult> {
    const result = await this.evalScript(completeRegistrationScript, {
      keys: [
        this.keys.reservation(input.normalizedUsername),
        this.keys.user(input.userId),
        this.keys.username(input.normalizedUsername),
        this.keys.firebase(input.firebaseUid),
        this.keys.email(input.email),
        this.keys.users(),
        this.keys.adminCount(),
      ],
      arguments: [
        input.owner,
        input.userId,
        input.firebaseUid,
        input.username,
        input.normalizedUsername,
        input.email,
        input.emailKind,
        input.emailVerified ? 'true' : 'false',
        input.createdAt,
        input.initialAdmin ? '1' : '0',
      ],
    });

    return this.readCompleteResult(result);
  }

  /**
   * Loads a user by the displayed username's canonical form.
   *
   * @param normalizedUsername Lowercase username.
   * @returns The user, or null when the username is not assigned.
   */
  async findByNormalizedUsername(normalizedUsername: string): Promise<UserRecord | null> {
    const userId = await this.command(this.redis.get(this.keys.username(normalizedUsername)));
    if (!userId) {
      return null;
    }

    return this.findById(userId);
  }

  /**
   * Loads a user by Firebase UID.
   *
   * @param firebaseUid Firebase identity identifier.
   * @returns The user, or null when this application has no record for that identity.
   */
  async findByFirebaseUid(firebaseUid: string): Promise<UserRecord | null> {
    const userId = await this.command(this.redis.get(this.keys.firebase(firebaseUid)));
    if (!userId) {
      return null;
    }

    return this.findById(userId);
  }

  /**
   * Loads a user by normalized email.
   *
   * @param email Lowercase email address.
   * @returns The user, or null when the address is not assigned.
   */
  async findByEmail(email: string): Promise<UserRecord | null> {
    const userId = await this.command(this.redis.get(this.keys.email(email)));
    if (!userId) {
      return null;
    }

    return this.findById(userId);
  }

  /**
   * Loads a user by application id.
   *
   * @param userId Application user identifier.
   * @returns The user, or null when the hash does not exist.
   */
  async findById(userId: string): Promise<UserRecord | null> {
    const hash = await this.command(this.redis.hGetAll(this.keys.user(userId)));
    if (Object.keys(hash).length === 0) {
      return null;
    }

    return this.readUser(hash);
  }

  /**
   * Lists application users.
   * The result is unordered. Callers sort it for display.
   *
   * @returns Stored users. Incomplete hashes are skipped and logged.
   */
  async listUsers(): Promise<UserRecord[]> {
    const ids = await this.command(this.redis.sMembers(this.keys.users()));
    const users: UserRecord[] = [];

    for (const userId of ids) {
      const user = await this.findById(userId);
      if (user) {
        users.push(user);
      }
    }

    return users;
  }

  /**
   * Returns the number of active administrators.
   * The counter is maintained by the role and status scripts. It is not derived by scanning users.
   *
   * @returns Zero when the counter has never been set.
   */
  async getActiveAdminCount(): Promise<number> {
    const value = await this.command(this.redis.get(this.keys.adminCount()));
    const count = Number(value ?? '0');
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  /**
   * Changes a user's role and the active-admin counter in one script.
   *
   * @param input Target user, next role, and timestamp.
   * @returns The script result. `last_admin` means nothing was changed.
   */
  async changeRole(input: {
    userId: string;
    role: AccountRole;
    updatedAt: string;
  }): Promise<RoleChangeResult> {
    const result = await this.evalScript(changeRoleScript, {
      keys: [this.keys.user(input.userId), this.keys.adminCount()],
      arguments: [input.role, input.updatedAt],
    });

    return this.readRoleResult(result);
  }

  /**
   * Changes approval status and the active-admin counter in one script.
   *
   * @param input Target user, next status, and timestamp.
   * @returns The script result. `last_admin` means nothing was changed.
   */
  async changeStatus(input: {
    userId: string;
    status: Extract<AccountStatus, 'active' | 'denied'>;
    updatedAt: string;
  }): Promise<StatusChangeResult> {
    const result = await this.evalScript(changeStatusScript, {
      keys: [this.keys.user(input.userId), this.keys.adminCount()],
      arguments: [input.status, input.updatedAt],
    });

    return this.readStatusResult(result);
  }

  /**
   * Caches an email verification observation from Firebase.
   *
   * @param input User id and the verified flag.
   */
  async updateEmailVerified(input: {
    userId: string;
    emailVerified: boolean;
    updatedAt: string;
  }): Promise<void> {
    await this.evalScript(updateEmailVerifiedScript, {
      keys: [this.keys.user(input.userId)],
      arguments: [input.emailVerified ? 'true' : 'false', input.updatedAt],
    });
  }

  /**
   * Reads every value stored under the configured prefix.
   * Tests use this to prove passwords were not written. It is not used by request handling.
   *
   * @returns Raw Redis values. Hashes are flattened to their field values.
   */
  async readAllValuesForAudit(): Promise<string[]> {
    const values: string[] = [];
    let cursor = '0';

    do {
      const page = await this.command(
        this.redis.scan(cursor, { MATCH: `${this.config.redisKeyPrefix}*`, COUNT: 200 }),
      );
      cursor = String(page.cursor);

      for (const key of page.keys) {
        const keyType = await this.command(this.redis.type(key));
        if (keyType === 'hash') {
          const hash = await this.command(this.redis.hGetAll(key));
          values.push(...Object.values(hash));
        } else if (keyType === 'string') {
          const value = await this.command(this.redis.get(key));
          if (value) {
            values.push(value);
          }
        } else if (keyType === 'set') {
          values.push(...(await this.command(this.redis.sMembers(key))));
        }
      }
    } while (cursor !== '0');

    return values;
  }

  /**
   * Deletes keys under the configured prefix.
   * Integration tests call this during cleanup. The prefix must be test-specific.
   */
  async deletePrefixedKeys(): Promise<void> {
    let cursor = '0';

    do {
      const page = await this.command(
        this.redis.scan(cursor, { MATCH: `${this.config.redisKeyPrefix}*`, COUNT: 200 }),
      );
      cursor = String(page.cursor);
      if (page.keys.length > 0) {
        await this.command(this.redis.del(page.keys));
      }
    } while (cursor !== '0');
  }

  /**
   * Runs a Lua script. Arguments are strings, which is the Redis EVAL contract.
   *
   * @param script Lua source.
   * @param options Keys and string arguments.
   * @returns The script reply.
   */
  private async evalScript(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown> {
    return this.command(this.redis.eval(script, options));
  }

  /**
   * Applies the shared Redis timeout and availability mapping.
   *
   * @param operation Redis command promise.
   * @returns The command result.
   */
  private async command<T>(operation: Promise<T>): Promise<T> {
    return executeRedis(operation, this.config.dependencyTimeoutMs, this.logger);
  }

  /**
   * Converts a hash into a user record.
   * A hash that does not contain the expected fields is treated as unavailable rather than guessed.
   *
   * @param hash Redis hash fields.
   * @returns The user record.
   */
  private readUser(hash: Record<string, string>): UserRecord {
    const user = {
      id: hash.id,
      firebaseUid: hash.firebaseUid,
      username: hash.username,
      normalizedUsername: hash.normalizedUsername,
      email: hash.email,
      emailKind: hash.emailKind,
      role: hash.role,
      status: hash.status,
      emailVerified: hash.emailVerified,
      createdAt: hash.createdAt,
      updatedAt: hash.updatedAt,
    };

    if (
      !user.id ||
      !user.firebaseUid ||
      !user.username ||
      !user.normalizedUsername ||
      !user.email ||
      (user.emailKind !== 'real' && user.emailKind !== 'synthetic') ||
      (user.role !== 'user' && user.role !== 'admin') ||
      (user.status !== 'pending' && user.status !== 'active' && user.status !== 'denied') ||
      (user.emailVerified !== 'true' && user.emailVerified !== 'false') ||
      !user.createdAt ||
      !user.updatedAt
    ) {
      this.logger.error({ event: 'corrupt_user_record' }, 'stored user record is incomplete');
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The authorization store returned an incomplete user record.',
      );
    }

    return {
      id: user.id,
      firebaseUid: user.firebaseUid,
      username: user.username,
      normalizedUsername: user.normalizedUsername,
      email: user.email,
      emailKind: user.emailKind,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified === 'true',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  /**
   * Narrows a Lua reply to a reservation result.
   *
   * @param result Script reply.
   * @returns The reservation result.
   */
  private readReserveResult(result: unknown): ReserveUsernameResult {
    if (result === 'ok' || result === 'username_taken' || result === 'reservation_held') {
      return result;
    }

    throw this.unexpectedScriptResult(result);
  }

  /**
   * Narrows a Lua reply to a registration result.
   *
   * @param result Script reply.
   * @returns The registration result.
   */
  private readCompleteResult(result: unknown): CompleteRegistrationResult {
    if (
      result === 'ok' ||
      result === 'reservation_missing' ||
      result === 'reservation_mismatch' ||
      result === 'username_taken' ||
      result === 'firebase_taken' ||
      result === 'email_taken' ||
      result === 'admin_exists'
    ) {
      return result;
    }

    throw this.unexpectedScriptResult(result);
  }

  /**
   * Narrows a Lua reply to a role-change result.
   *
   * @param result Script reply.
   * @returns The role-change result.
   */
  private readRoleResult(result: unknown): RoleChangeResult {
    if (
      result === 'ok' ||
      result === 'unchanged' ||
      result === 'not_found' ||
      result === 'last_admin' ||
      result === 'invalid_role'
    ) {
      return result;
    }

    throw this.unexpectedScriptResult(result);
  }

  /**
   * Narrows a Lua reply to a status-change result.
   *
   * @param result Script reply.
   * @returns The status-change result.
   */
  private readStatusResult(result: unknown): StatusChangeResult {
    if (
      result === 'ok' ||
      result === 'unchanged' ||
      result === 'not_found' ||
      result === 'last_admin' ||
      result === 'invalid_status'
    ) {
      return result;
    }

    throw this.unexpectedScriptResult(result);
  }

  /**
   * Fails closed when a script returns a value this version does not understand.
   *
   * @param result Script reply.
   * @returns Availability error.
   */
  private unexpectedScriptResult(result: unknown): ApplicationError {
    this.logger.error(
      { event: 'unexpected_redis_script_result', resultType: typeof result },
      'unexpected Redis script result',
    );
    return new ApplicationError(
      503,
      ErrorCodes.dependencyUnavailable,
      'The authorization store returned an unexpected result.',
    );
  }
}
