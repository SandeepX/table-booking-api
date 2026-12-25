import type { Request } from 'express';

export type AppRole = 'CUSTOMER' | 'STAFF' | 'ADMIN';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: AppRole;
}

export interface RequestContext {
  requestId: string;
  user?: AuthenticatedUser;
}

export type AppRequest = Request & Partial<RequestContext>;
