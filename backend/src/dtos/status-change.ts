import { z } from 'zod';

/** Administrator status change. Pending is not a target status. */
export type StatusChangeRequest = {
  status: 'active' | 'denied';
};

/**
 * Builds the status-change schema.
 *
 * @returns Strict schema.
 */
export function statusChangeSchema(): z.ZodType<StatusChangeRequest> {
  return z.strictObject({
    status: z.enum(['active', 'denied']),
  });
}
