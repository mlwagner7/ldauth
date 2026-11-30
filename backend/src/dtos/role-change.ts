import { z } from 'zod';

/** Administrator role change. */
export type RoleChangeRequest = {
  role: 'user' | 'admin';
};

/**
 * Builds the role-change schema.
 *
 * @returns Strict schema.
 */
export function roleChangeSchema(): z.ZodType<RoleChangeRequest> {
  return z.strictObject({
    role: z.enum(['user', 'admin']),
  });
}
