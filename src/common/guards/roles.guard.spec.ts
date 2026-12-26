import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../interfaces/request-context.interface';
import { RolesGuard } from './roles.guard';

function contextFor(user?: AuthenticatedUser): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  it('allows routes without @Roles metadata', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(contextFor())).toBe(true);
  });

  it('allows a user whose role is required', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.ADMIN]);
    const user: AuthenticatedUser = {
      id: '1',
      email: 'admin@example.com',
      role: 'ADMIN',
    };
    expect(guard.canActivate(contextFor(user))).toBe(true);
  });

  it('rejects a user with a different role with 403', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.ADMIN, Role.STAFF]);
    const user: AuthenticatedUser = {
      id: '1',
      email: 'customer@example.com',
      role: 'CUSTOMER',
    };
    expect(() => guard.canActivate(contextFor(user))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects unauthenticated requests when roles are required', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.STAFF]);
    expect(() => guard.canActivate(contextFor())).toThrow(
      UnauthorizedException,
    );
  });
});
