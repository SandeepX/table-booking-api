import { SetMetadata } from '@nestjs/common';
import type { AppRole } from '../interfaces/request-context.interface';

export const ROLES_KEY = 'roles';

/** Requires the authenticated user to have at least one of the given roles. */
export const Roles = (...roles: AppRole[]) => SetMetadata(ROLES_KEY, roles);
