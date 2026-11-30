/**
 * Atomically reserves a username when no completed user and no other reservation exist.
 * KEYS: reservation, username index. ARGV: reservation value, TTL seconds.
 */
export const reserveUsernameScript = `
if redis.call('EXISTS', KEYS[2]) == 1 then
  return 'username_taken'
end
local ok = redis.call('SET', KEYS[1], ARGV[1], 'NX', 'EX', ARGV[2])
if not ok then
  return 'reservation_held'
end
return 'ok'
`;

/**
 * Records the Firebase UID on a reservation without taking ownership from another caller.
 * KEYS: reservation. ARGV: owner, firebase UID, fallback TTL seconds.
 */
export const markReservationScript = `
local current = redis.call('GET', KEYS[1])
if not current then
  return 'missing'
end
local owner, userId = string.match(current, '^([^|]+)|([^|]+)|')
if owner ~= ARGV[1] or not userId then
  return 'mismatch'
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 1 then
  ttl = tonumber(ARGV[3])
end
redis.call('SET', KEYS[1], owner .. '|' .. userId .. '|' .. ARGV[2], 'EX', ttl)
return 'ok'
`;

/**
 * Deletes a reservation only when the caller still owns it.
 * KEYS: reservation. ARGV: owner.
 */
export const releaseReservationScript = `
local current = redis.call('GET', KEYS[1])
if not current then
  return 'missing'
end
local owner = string.match(current, '^([^|]+)')
if owner ~= ARGV[1] then
  return 'mismatch'
end
redis.call('DEL', KEYS[1])
return 'ok'
`;

/**
 * Persists a user and its indexes, then removes the reservation.
 * Normal registration is forced to role user and status pending.
 * The initial administrator path is the only writer that may create an active admin, and only when the counter is zero.
 * KEYS: reservation, user hash, username index, firebase index, email index, user set, admin count.
 * ARGV: owner, user id, firebase UID, username, normalized username, email, email kind, emailVerified, createdAt, initialAdmin flag.
 */
export const completeRegistrationScript = `
local current = redis.call('GET', KEYS[1])
if not current then
  return 'reservation_missing'
end
local owner, reservedUserId, reservedUid = string.match(current, '^([^|]+)|([^|]+)|(.*)$')
if owner ~= ARGV[1] or reservedUserId ~= ARGV[2] then
  return 'reservation_mismatch'
end
if reservedUid ~= '' and reservedUid ~= ARGV[3] then
  return 'reservation_mismatch'
end
if redis.call('EXISTS', KEYS[3]) == 1 then
  return 'username_taken'
end
if redis.call('EXISTS', KEYS[4]) == 1 then
  return 'firebase_taken'
end
if redis.call('EXISTS', KEYS[5]) == 1 then
  return 'email_taken'
end

local role = 'user'
local status = 'pending'
if ARGV[10] == '1' then
  local count = tonumber(redis.call('GET', KEYS[7]) or '0')
  if count > 0 then
    return 'admin_exists'
  end
  role = 'admin'
  status = 'active'
end

redis.call('HSET', KEYS[2],
  'id', ARGV[2],
  'firebaseUid', ARGV[3],
  'username', ARGV[4],
  'normalizedUsername', ARGV[5],
  'email', ARGV[6],
  'emailKind', ARGV[7],
  'role', role,
  'status', status,
  'emailVerified', ARGV[8],
  'createdAt', ARGV[9],
  'updatedAt', ARGV[9]
)
redis.call('SET', KEYS[3], ARGV[2])
redis.call('SET', KEYS[4], ARGV[2])
redis.call('SET', KEYS[5], ARGV[2])
redis.call('SADD', KEYS[6], ARGV[2])
redis.call('DEL', KEYS[1])
if ARGV[10] == '1' then
  redis.call('INCR', KEYS[7])
end
return 'ok'
`;

/**
 * Changes a role and the active-admin counter together.
 * Demotion of the last active administrator returns last_admin and changes nothing.
 * KEYS: user hash, admin count. ARGV: new role, updatedAt.
 */
export const changeRoleScript = `
local role = redis.call('HGET', KEYS[1], 'role')
local status = redis.call('HGET', KEYS[1], 'status')
if not role then
  return 'not_found'
end
if role == ARGV[1] then
  return 'unchanged'
end
if ARGV[1] ~= 'user' and ARGV[1] ~= 'admin' then
  return 'invalid_role'
end
local count = tonumber(redis.call('GET', KEYS[2]) or '0')
local activeAdmin = role == 'admin' and status == 'active'
if ARGV[1] == 'user' and activeAdmin and count <= 1 then
  return 'last_admin'
end
redis.call('HSET', KEYS[1], 'role', ARGV[1], 'updatedAt', ARGV[2])
if activeAdmin and ARGV[1] == 'user' then
  redis.call('DECR', KEYS[2])
elseif status == 'active' and role == 'user' and ARGV[1] == 'admin' then
  redis.call('INCR', KEYS[2])
end
return 'ok'
`;

/**
 * Changes approval status and the active-admin counter together.
 * Disabling the last active administrator returns last_admin and changes nothing.
 * KEYS: user hash, admin count. ARGV: new status, updatedAt.
 */
export const changeStatusScript = `
local role = redis.call('HGET', KEYS[1], 'role')
local status = redis.call('HGET', KEYS[1], 'status')
if not role then
  return 'not_found'
end
if ARGV[1] ~= 'active' and ARGV[1] ~= 'denied' then
  return 'invalid_status'
end
if status == ARGV[1] then
  return 'unchanged'
end
local count = tonumber(redis.call('GET', KEYS[2]) or '0')
local wasActiveAdmin = role == 'admin' and status == 'active'
local willBeActiveAdmin = role == 'admin' and ARGV[1] == 'active'
if wasActiveAdmin and not willBeActiveAdmin and count <= 1 then
  return 'last_admin'
end
redis.call('HSET', KEYS[1], 'status', ARGV[1], 'updatedAt', ARGV[2])
if wasActiveAdmin and not willBeActiveAdmin then
  redis.call('DECR', KEYS[2])
elseif willBeActiveAdmin and not wasActiveAdmin then
  redis.call('INCR', KEYS[2])
end
return 'ok'
`;

/**
 * Updates the cached email verification flag.
 * KEYS: user hash. ARGV: 'true' or 'false', updatedAt.
 */
export const updateEmailVerifiedScript = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return 'not_found'
end
redis.call('HSET', KEYS[1], 'emailVerified', ARGV[1], 'updatedAt', ARGV[2])
return 'ok'
`;

/**
 * Increments a rate-limit counter and guarantees the key expires.
 * A missing TTL is repaired so a crashed process cannot leave a permanent lockout key.
 * KEYS: counter. ARGV: window seconds. Returns {count, ttl}.
 */
export const consumeRateLimitScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;
