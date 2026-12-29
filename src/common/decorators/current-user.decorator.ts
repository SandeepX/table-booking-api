import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  AppRequest,
  AuthenticatedUser,
} from '../interfaces/request-context.interface';

/** Injects the authenticated user attached to the request by JwtAuthGuard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<AppRequest>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required', {
        errorCode: 'MISSING_TOKEN',
      });
    }
    return request.user;
  },
);

/** Same as CurrentUser, but returns null on public routes with no token. */
export const OptionalCurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser | null => {
    const request = ctx.switchToHttp().getRequest<AppRequest>();
    return request.user ?? null;
  },
);
