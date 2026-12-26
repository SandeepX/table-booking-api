import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import type {
  AppRequest,
  AppRole,
} from '../interfaces/request-context.interface';

/**
 * Global authorization guard: checks @Roles(...) metadata set on a handler
 * or controller class against the role in the verified access token.
 * Routes without @Roles() are allowed for any authenticated user.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<AppRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest<AppRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException('Authentication required', {
        errorCode: 'MISSING_TOKEN',
      });
    }

    if (!requiredRoles.includes(user.role)) {
      throw new ForbiddenException(
        'You do not have permission to access this resource',
        { errorCode: 'FORBIDDEN' },
      );
    }
    return true;
  }
}
