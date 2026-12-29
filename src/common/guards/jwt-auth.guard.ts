import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type {
  AppRequest,
  AppRole,
} from '../interfaces/request-context.interface';

interface AccessTokenPayload {
  sub: string;
  email: string;
  role: AppRole;
  branchId?: string | null;
  type: 'access';
  exp?: number;
}

const ROLES: readonly AppRole[] = ['CUSTOMER', 'STAFF', 'ADMIN'];

function isAccessTokenPayload(value: unknown): value is AccessTokenPayload {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Record<string, unknown>;
  return (
    typeof payload.sub === 'string' &&
    typeof payload.email === 'string' &&
    typeof payload.role === 'string' &&
    ROLES.includes(payload.role as AppRole) &&
    (payload.branchId === undefined ||
      payload.branchId === null ||
      typeof payload.branchId === 'string') &&
    payload.type === 'access' &&
    typeof payload.exp === 'number'
  );
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * Global authentication guard: every route requires a valid access JWT
 * unless it is decorated with @Public().
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AppRequest>();
    if (isPublic) {
      // Best effort: attach the user on public routes when a valid token is sent.
      const publicToken = extractBearerToken(request.headers.authorization);
      if (publicToken) {
        try {
          const payload = await this.jwtService.verifyAsync(publicToken);
          if (isAccessTokenPayload(payload)) {
            request.user = {
              id: payload.sub,
              email: payload.email,
              role: payload.role,
              branchId: payload.branchId ?? null,
            };
          }
        } catch {
          // Invalid tokens are ignored on public routes.
        }
      }
      return true;
    }

    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Missing bearer token', {
        errorCode: 'MISSING_TOKEN',
      });
    }

    let payload: unknown;
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token', {
        errorCode: 'INVALID_TOKEN',
      });
    }

    if (!isAccessTokenPayload(payload)) {
      throw new UnauthorizedException('Invalid access token', {
        errorCode: 'INVALID_TOKEN',
      });
    }

    request.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      branchId: payload.branchId ?? null,
    };
    return true;
  }
}
