import type { UserRecord } from '../models/user';

declare global {
  namespace Express {
    interface Locals {
      requestId?: string;
      user?: UserRecord;
      internalService?: boolean;
    }
  }
}

export {};
