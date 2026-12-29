import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';

interface FakeRequest {
  headers: { authorization?: string };
  user?: unknown;
}

function contextFor(request: FakeRequest): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let jwtService: { verifyAsync: jest.Mock };
  let guard: JwtAuthGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    jwtService = { verifyAsync: jest.fn() };
    guard = new JwtAuthGuard(
      reflector as unknown as Reflector,
      jwtService as unknown as JwtService,
    );
  });

  it('skips authentication on @Public routes', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(
      true,
    );
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('rejects requests without a bearer token', async () => {
    await expect(
      guard.canActivate(contextFor({ headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects requests with an invalid/expired token', async () => {
    jwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));
    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: 'Bearer bad-token' } }),
      ),
    ).rejects.toMatchObject({
      status: 401,
      response: { errorCode: 'INVALID_TOKEN' },
    });
  });

  it('rejects a non-access token even if the signature is valid', async () => {
    jwtService.verifyAsync.mockResolvedValue({
      sub: '1',
      email: 'a@example.com',
      role: 'ADMIN',
      type: 'refresh',
      exp: 1,
    });
    await expect(
      guard.canActivate(
        contextFor({ headers: { authorization: 'Bearer some-token' } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('attaches the verified user to the request', async () => {
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      email: 'staff@example.com',
      role: 'STAFF',
      type: 'access',
      exp: 9999999999,
    });
    const request: FakeRequest = {
      headers: { authorization: 'Bearer valid-token' },
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(jwtService.verifyAsync).toHaveBeenCalledWith('valid-token');
    expect(request.user).toEqual({
      id: 'user-1',
      email: 'staff@example.com',
      role: 'STAFF',
      branchId: null,
    });
  });
});
