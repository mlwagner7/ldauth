import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';

import pino from 'pino';

import { ApplicationError, ErrorCodes } from '../../src/errors/application-error';
import type { UserRecord } from '../../src/models/user';
import type { IdentityProvider, UserStore } from '../../src/services/contracts';
import { AuthenticationService } from '../../src/services/authentication-service';
import { AuthorizationService } from '../../src/services/authorization-service';
import { PasswordResetService } from '../../src/services/password-reset-service';
import { UserAdministrationService } from '../../src/services/user-administration-service';
import { UserService } from '../../src/services/user-service';
import { testConfig } from '../helpers/test-config';

const password = 'correct horse battery';
const context = { requestId: 'request-1' };

describe('registration service', () => {
  it('creates a pending user and does not let the caller choose a role', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    const service = new UserService(users, firebase, testConfig(), silentLogger());

    const user = await service.register(
      { username: 'Ada.Lovelace', password, email: 'Ada@Example.com', source: 'browser' },
      context,
    );

    expect(user.role).toBe('user');
    expect(user.status).toBe('pending');
    expect(user.email).toBe('ada@example.com');
    expect(user.normalizedUsername).toBe('ada.lovelace');
    expect(firebase.created[0]?.emailVerified).toBe(false);
    expect(firebase.verificationEmails).toBe(1);
    expect(firebase.claims.get(user.firebaseUid)).toBe('user');
  });

  it('uses a synthetic identity when an internal account has no email', async () => {
    const firebase = new FakeFirebase();
    const service = new UserService(new FakeUsers(), firebase, testConfig(), silentLogger());
    const user = await service.register(
      { username: 'ada.lovelace', password, source: 'internal' },
      context,
    );

    expect(user.emailKind).toBe('synthetic');
    expect(user.email).toBe('ada.lovelace@internal.ldauth.invalid');
    expect(user.emailVerified).toBe(true);
    expect(firebase.verificationEmails).toBe(0);
  });

  it('rejects a duplicate username before calling Firebase', async () => {
    const users = new FakeUsers();
    users.takenUsernames.add('ada.lovelace');
    const firebase = new FakeFirebase();
    const service = new UserService(users, firebase, testConfig(), silentLogger());

    await expect(
      service.register({ username: 'ada.lovelace', password, source: 'internal' }, context),
    ).rejects.toMatchObject({ code: ErrorCodes.usernameConflict });
    expect(firebase.created).toHaveLength(0);
  });

  it('releases the reservation when Firebase account creation fails', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    firebase.failCreate = true;
    const service = new UserService(users, firebase, testConfig(), silentLogger());

    await expect(
      service.register({ username: 'ada.lovelace', password, source: 'internal' }, context),
    ).rejects.toBeInstanceOf(ApplicationError);
    expect(users.reservations.size).toBe(0);
    expect(firebase.deleted).toHaveLength(0);
  });

  it('deletes the Firebase account it just created when Redis persistence fails', async () => {
    const users = new FakeUsers();
    users.completeResult = 'email_taken';
    const firebase = new FakeFirebase();
    const service = new UserService(users, firebase, testConfig(), silentLogger());

    await expect(
      service.register(
        { username: 'ada.lovelace', password, email: 'ada@example.com', source: 'browser' },
        context,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.emailConflict });
    expect(firebase.deleted).toEqual(['uid-1']);
    expect(users.reservations.size).toBe(0);
  });

  it('leaves the Firebase account in place when Redis already owns that identity', async () => {
    const users = new FakeUsers();
    users.completeResult = 'firebase_taken';
    users.ownedFirebaseUids.add('uid-1');
    const firebase = new FakeFirebase();
    const service = new UserService(users, firebase, testConfig(), silentLogger());

    await expect(
      service.register({ username: 'ada.lovelace', password, source: 'internal' }, context),
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(firebase.deleted).toHaveLength(0);
  });
});

describe('authentication service', () => {
  const authorization = new AuthorizationService();

  it('returns an access token whose role claim matches Redis', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'active' });
    const service = new AuthenticationService(users, firebase, authorization, silentLogger());

    const result = await service.authenticate({ username: 'Ada.Lovelace', password }, context);
    expect(result.accessToken).toBe('access.uid-1.user');
    expect(result.refreshToken).toBe('refresh-uid-1');
    expect(result.user.role).toBe('user');
  });

  it('reports a role change while the presented token still carries the old claim', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'active' });
    const service = new AuthenticationService(users, firebase, authorization, silentLogger());
    const result = await service.authenticate({ username: 'Ada.Lovelace', password }, context);
    users.users.get('user-1')!.role = 'admin';

    await expect(service.validateAccessToken(result.accessToken)).resolves.toEqual({
      valid: true,
      role: 'admin',
      roleChanged: true,
    });

    const refreshed = await service.refresh(result.refreshToken, context);
    expect(refreshed.accessToken).toBe('access.uid-1.admin');
    await expect(service.validateAccessToken(refreshed.accessToken)).resolves.toEqual({
      valid: true,
      role: 'admin',
      roleChanged: false,
    });
  });

  it('returns the same error for an unknown user and a bad password', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'active' });
    const service = new AuthenticationService(users, firebase, authorization, silentLogger());

    await expect(
      service.authenticate({ username: 'missing.user', password }, context),
    ).rejects.toMatchObject({ statusCode: 401, code: ErrorCodes.invalidCredentials });
    await expect(
      service.authenticate(
        { username: 'Ada.Lovelace', password: 'not the real passphrase' },
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 401, code: ErrorCodes.invalidCredentials });
  });

  it('rejects pending and denied accounts after the password is verified', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'pending' });
    const service = new AuthenticationService(users, firebase, authorization, silentLogger());

    await expect(
      service.authenticate({ username: 'Ada.Lovelace', password }, context),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ErrorCodes.accountPending,
    });
    expect(firebase.exchanges).toBe(0);

    users.users.get('user-1')!.status = 'denied';
    await expect(
      service.authenticate({ username: 'Ada.Lovelace', password }, context),
    ).rejects.toMatchObject({
      code: ErrorCodes.accountDenied,
    });
  });

  it('fails closed when the session identity is not an application user', async () => {
    const service = new AuthenticationService(
      new FakeUsers(),
      new FakeFirebase(),
      authorization,
      silentLogger(),
    );

    await expect(service.verifyAccessToken('access.missing-uid.user')).rejects.toMatchObject({
      statusCode: 401,
    });
    await expect(service.validateAccessToken('not-a-token')).resolves.toEqual({ valid: false });
  });
});

describe('administration service', () => {
  it('refuses to approve a real account until Firebase reports the email verified', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'pending', emailKind: 'real', emailVerified: false });
    const admin = await seedAdmin(users);
    const service = new UserAdministrationService(
      users,
      firebase,
      new AuthorizationService(),
      testConfig(),
      silentLogger(),
    );

    await expect(service.changeStatus(admin, 'user-1', 'active', context)).rejects.toMatchObject({
      code: ErrorCodes.emailUnverified,
    });
  });

  it('approves a synthetic internal account without an email mailbox', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { status: 'pending', emailKind: 'synthetic', emailVerified: true });
    const admin = await seedAdmin(users);
    const service = new UserAdministrationService(
      users,
      firebase,
      new AuthorizationService(),
      testConfig(),
      silentLogger(),
    );

    const updated = await service.changeStatus(admin, 'user-1', 'active', context);
    expect(updated.status).toBe('active');
  });

  it('refuses to demote the last active administrator', async () => {
    const users = new FakeUsers();
    users.roleResult = 'last_admin';
    const admin = await seedAdmin(users);
    const service = new UserAdministrationService(
      users,
      new FakeFirebase(),
      new AuthorizationService(),
      testConfig(),
      silentLogger(),
    );

    await expect(service.changeRole(admin, admin.id, 'user', context)).rejects.toMatchObject({
      code: ErrorCodes.lastAdministrator,
    });
  });

  it('rejects a normal user who calls an administrative operation', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    const user = await seed(users, firebase, { status: 'active' });
    const service = new UserAdministrationService(
      users,
      firebase,
      new AuthorizationService(),
      testConfig(),
      silentLogger(),
    );

    await expect(service.listUsers(user)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('password recovery', () => {
  it('does not send mail for an unknown user or a synthetic account', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, {
      emailKind: 'synthetic',
      email: 'ada.lovelace@internal.ldauth.invalid',
    });
    const service = new PasswordResetService(users, firebase, silentLogger());

    await service.requestPasswordReset('missing.user', context);
    await service.requestPasswordReset('ada.lovelace', context);
    expect(firebase.passwordResets).toBe(0);
  });

  it('sends a reset for a real recovery address', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    await seed(users, firebase, { emailKind: 'real', email: 'ada@example.com' });
    const service = new PasswordResetService(users, firebase, silentLogger());

    await service.requestPasswordReset('Ada@Example.com', context);
    expect(firebase.passwordResets).toBe(1);
  });

  it('returns successfully when Firebase has no account for the recovery address', async () => {
    const users = new FakeUsers();
    const firebase = new FakeFirebase();
    firebase.resetResult = 'not_found';
    await seed(users, firebase, { emailKind: 'real', email: 'ada@example.com' });
    const service = new PasswordResetService(users, firebase, silentLogger());

    await expect(service.requestPasswordReset('ada@example.com', context)).resolves.toBeUndefined();
    expect(firebase.passwordResets).toBe(0);
  });
});

/**
 * Stores users in memory and imitates the reservation results the service branches on.
 */
class FakeUsers implements UserStore {
  readonly reservations = new Map<string, string>();
  readonly users = new Map<string, UserRecord>();
  readonly takenUsernames = new Set<string>();
  readonly ownedFirebaseUids = new Set<string>();
  completeResult: 'ok' | 'email_taken' | 'firebase_taken' = 'ok';
  roleResult: 'ok' | 'last_admin' = 'ok';
  statusResult: 'ok' | 'last_admin' = 'ok';

  async reserveUsername(input: {
    normalizedUsername: string;
    owner: string;
    userId: string;
  }): Promise<'ok' | 'username_taken' | 'reservation_held'> {
    if (this.takenUsernames.has(input.normalizedUsername)) {
      return 'username_taken';
    }

    if (this.reservations.has(input.normalizedUsername)) {
      return 'reservation_held';
    }

    this.reservations.set(input.normalizedUsername, `${input.owner}|${input.userId}|`);
    return 'ok';
  }

  async markReservationFirebaseCreated(input: {
    normalizedUsername: string;
    owner: string;
    firebaseUid: string;
  }): Promise<boolean> {
    const current = this.reservations.get(input.normalizedUsername);
    if (!current?.startsWith(`${input.owner}|`)) {
      return false;
    }

    const userId = current.split('|')[1] ?? '';
    this.reservations.set(
      input.normalizedUsername,
      `${input.owner}|${userId}|${input.firebaseUid}`,
    );
    return true;
  }

  async releaseReservation(input: { normalizedUsername: string; owner: string }): Promise<void> {
    const current = this.reservations.get(input.normalizedUsername);
    if (current?.startsWith(`${input.owner}|`)) {
      this.reservations.delete(input.normalizedUsername);
    }
  }

  async completeRegistration(input: {
    owner: string;
    userId: string;
    firebaseUid: string;
    username: string;
    normalizedUsername: string;
    email: string;
    emailKind: 'real' | 'synthetic';
    emailVerified: boolean;
    createdAt: string;
    initialAdmin: boolean;
  }): Promise<'ok' | 'email_taken' | 'firebase_taken'> {
    if (this.completeResult !== 'ok') {
      return this.completeResult;
    }

    this.users.set(input.userId, {
      id: input.userId,
      firebaseUid: input.firebaseUid,
      username: input.username,
      normalizedUsername: input.normalizedUsername,
      email: input.email,
      emailKind: input.emailKind,
      role: input.initialAdmin ? 'admin' : 'user',
      status: input.initialAdmin ? 'active' : 'pending',
      emailVerified: input.emailVerified,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    });
    this.takenUsernames.add(input.normalizedUsername);
    this.reservations.delete(input.normalizedUsername);
    return 'ok';
  }

  async findByNormalizedUsername(normalizedUsername: string): Promise<UserRecord | null> {
    return (
      [...this.users.values()].find((user) => user.normalizedUsername === normalizedUsername) ??
      null
    );
  }

  async findByFirebaseUid(firebaseUid: string): Promise<UserRecord | null> {
    if (this.ownedFirebaseUids.has(firebaseUid)) {
      return this.sampleOwned(firebaseUid);
    }

    return [...this.users.values()].find((user) => user.firebaseUid === firebaseUid) ?? null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    return [...this.users.values()].find((user) => user.email === email) ?? null;
  }

  async findById(userId: string): Promise<UserRecord | null> {
    return this.users.get(userId) ?? null;
  }

  async listUsers(): Promise<UserRecord[]> {
    return [...this.users.values()];
  }

  async changeRole(input: {
    userId: string;
    role: 'user' | 'admin';
    updatedAt: string;
  }): Promise<'ok' | 'last_admin'> {
    if (this.roleResult !== 'ok') {
      return this.roleResult;
    }

    const user = this.users.get(input.userId);
    if (user) {
      user.role = input.role;
      user.updatedAt = input.updatedAt;
    }

    return 'ok';
  }

  async changeStatus(input: {
    userId: string;
    status: 'active' | 'denied';
    updatedAt: string;
  }): Promise<'ok' | 'last_admin'> {
    if (this.statusResult !== 'ok') {
      return this.statusResult;
    }

    const user = this.users.get(input.userId);
    if (user) {
      user.status = input.status;
      user.updatedAt = input.updatedAt;
    }

    return 'ok';
  }

  async updateEmailVerified(): Promise<void> {
    return undefined;
  }

  /**
   * Represents a pre-existing Redis record so compensation refuses to delete it.
   *
   * @param firebaseUid Firebase UID.
   * @returns Placeholder user.
   */
  private sampleOwned(firebaseUid: string): UserRecord {
    return {
      id: 'owned',
      firebaseUid,
      username: 'owned',
      normalizedUsername: 'owned',
      email: 'owned@example.com',
      emailKind: 'real',
      role: 'user',
      status: 'active',
      emailVerified: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }
}

/**
 * Records Firebase calls without leaving the process.
 */
class FakeFirebase implements IdentityProvider {
  readonly created: Array<{
    email: string;
    password: string;
    emailVerified: boolean;
    uid: string;
  }> = [];
  readonly deleted: string[] = [];
  failCreate = false;
  verificationEmails = 0;
  passwordResets = 0;
  resetResult: 'sent' | 'not_found' = 'sent';
  exchanges = 0;
  readonly claims = new Map<string, 'user' | 'admin'>();

  async createIdentity(input: {
    email: string;
    password: string;
    emailVerified: boolean;
    displayName: string;
  }): Promise<{ uid: string }> {
    if (this.failCreate) {
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider is unavailable.',
      );
    }

    const uid = `uid-${this.created.length + 1}`;
    this.created.push({
      email: input.email,
      password: input.password,
      emailVerified: input.emailVerified,
      uid,
    });
    return { uid };
  }

  async getIdentity(
    uid: string,
  ): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
    const found = this.created.find((identity) => identity.uid === uid);
    if (!found) {
      return null;
    }

    return { uid, email: found.email, emailVerified: found.emailVerified };
  }

  async deleteIdentityIfSafe(input: {
    uid: string;
    email: string;
    redisOwnsUid: boolean;
  }): Promise<'deleted' | 'left_in_place'> {
    if (input.redisOwnsUid) {
      return 'left_in_place';
    }

    const found = this.created.find(
      (identity) => identity.uid === input.uid && identity.email === input.email,
    );
    if (!found) {
      return 'left_in_place';
    }

    this.deleted.push(input.uid);
    return 'deleted';
  }

  async verifyPassword(
    email: string,
    passwordValue: string,
  ): Promise<{ uid: string; refreshToken: string }> {
    const found = this.created.find(
      (identity) => identity.email === email && identity.password === passwordValue,
    );
    if (!found) {
      throw new ApplicationError(
        401,
        ErrorCodes.invalidCredentials,
        'The username or password is incorrect.',
      );
    }

    return { uid: found.uid, refreshToken: `refresh-${found.uid}` };
  }

  async setRoleClaim(uid: string, role: 'user' | 'admin'): Promise<void> {
    this.claims.set(uid, role);
  }

  async exchangeRefreshToken(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    uid: string;
    role: 'user' | 'admin' | null;
  }> {
    this.exchanges += 1;
    const uid = refreshToken.startsWith('refresh-') ? refreshToken.slice('refresh-'.length) : '';
    const known = this.created.some((identity) => identity.uid === uid);
    if (!known) {
      throw new ApplicationError(
        401,
        ErrorCodes.authenticationRequired,
        'Authentication is required.',
      );
    }

    const role = this.claims.get(uid) ?? null;
    return {
      accessToken: `access.${uid}.${role ?? 'none'}`,
      refreshToken,
      expiresInSeconds: 3600,
      uid,
      role,
    };
  }

  async verifyAccessToken(
    accessToken: string,
  ): Promise<{ uid: string; role: 'user' | 'admin' | null }> {
    const [prefix, uid, role] = accessToken.split('.');
    if (prefix !== 'access' || !uid) {
      throw new ApplicationError(
        401,
        ErrorCodes.authenticationRequired,
        'Authentication is required.',
      );
    }

    return {
      uid,
      role: role === 'admin' || role === 'user' ? role : null,
    };
  }

  async revokeSessions(): Promise<void> {
    return undefined;
  }

  async sendPasswordReset(): Promise<'sent' | 'not_found'> {
    if (this.resetResult === 'not_found') {
      return 'not_found';
    }

    this.passwordResets += 1;
    return 'sent';
  }

  async sendEmailVerification(): Promise<'sent' | 'invalid_credentials'> {
    this.verificationEmails += 1;
    return 'sent';
  }
}

/**
 * Inserts one user and the matching Firebase credential.
 *
 * @param users Fake store.
 * @param firebase Fake identity provider.
 * @param overrides Account fields.
 * @returns Stored user.
 */
async function seed(
  users: FakeUsers,
  firebase: FakeFirebase,
  overrides: Partial<UserRecord>,
): Promise<UserRecord> {
  const created = await firebase.createIdentity({
    email: overrides.email ?? 'ada.lovelace@internal.ldauth.invalid',
    password,
    emailVerified: overrides.emailVerified ?? true,
    displayName: 'Ada.Lovelace',
  });
  const user: UserRecord = {
    id: 'user-1',
    firebaseUid: created.uid,
    username: 'Ada.Lovelace',
    normalizedUsername: 'ada.lovelace',
    email: overrides.email ?? 'ada.lovelace@internal.ldauth.invalid',
    emailKind: overrides.emailKind ?? 'synthetic',
    role: 'user',
    status: overrides.status ?? 'pending',
    emailVerified: overrides.emailVerified ?? true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  users.users.set(user.id, user);
  users.takenUsernames.add(user.normalizedUsername);
  return user;
}

/**
 * Inserts an active administrator directly into the fake store.
 *
 * @param users Fake store.
 * @returns Administrator record.
 */
async function seedAdmin(users: FakeUsers): Promise<UserRecord> {
  const admin: UserRecord = {
    id: 'admin-1',
    firebaseUid: 'admin-firebase',
    username: 'root.admin',
    normalizedUsername: 'root.admin',
    email: 'root@example.com',
    emailKind: 'real',
    role: 'admin',
    status: 'active',
    emailVerified: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  users.users.set(admin.id, admin);
  return admin;
}

/**
 * Creates a logger that discards output.
 *
 * @returns Silent Pino logger.
 */
function silentLogger() {
  const stream = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  return pino({ level: 'silent' }, stream);
}
