import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role, User } from '../../generated/prisma/client';
import { RefreshTokensRepository } from './refresh-tokens.repository';
import { TokenService } from './token.service';

const ACCESS_SECRET = 'unit-test-access-secret-at-least-32-characters';
const FAMILY_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const user: User = {
  id: USER_ID,
  email: 'customer@example.com',
  passwordHash: '$argon2id$hash',
  googleId: null,
  name: 'Test Customer',
  phone: null,
  role: Role.CUSTOMER,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeConfig(): ConfigService {
  return {
    get: jest.fn((key: string, defaultValue?: unknown) => {
      if (key === 'JWT_ACCESS_TTL_SECONDS') return 900;
      if (key === 'REFRESH_TOKEN_TTL_DAYS') return 7;
      return defaultValue;
    }),
  } as unknown as ConfigService;
}

function makeRepo() {
  return {
    create: jest.fn(),
    findByTokenHash: jest.fn(),
    revokeFamily: jest.fn(),
    claimAndCreateReplacement: jest.fn(),
  } as unknown as jest.Mocked<RefreshTokensRepository>;
}

describe('TokenService', () => {
  let repo: jest.Mocked<RefreshTokensRepository>;
  let jwtService: JwtService;
  let service: TokenService;

  beforeEach(() => {
    repo = makeRepo();
    jwtService = new JwtService({ secret: ACCESS_SECRET });
    service = new TokenService(jwtService, makeConfig(), repo);
  });

  it('issues an access JWT and stores only the SHA-256 hash of the refresh token', async () => {
    repo.create.mockResolvedValue({} as never);

    const tokens = await service.issueTokens(user);

    expect(tokens.tokenType).toBe('Bearer');
    expect(tokens.expiresIn).toBe(900);
    expect(tokens.refreshToken).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(tokens.refreshTokenExpiresAt.getTime()).toBeGreaterThan(
      Date.now() + 6 * 24 * 60 * 60 * 1000,
    );

    const decoded = jwtService.verify(tokens.accessToken, {
      secret: ACCESS_SECRET,
    });
    expect(decoded).toMatchObject({
      sub: user.id,
      email: user.email,
      role: Role.CUSTOMER,
      type: 'access',
    });
    expect(typeof decoded.exp).toBe('number');

    const stored = repo.create.mock.calls[0][0];
    expect(stored.tokenHash).toBe(sha256(tokens.refreshToken));
    expect(stored.tokenHash).not.toBe(tokens.refreshToken);
    expect(stored.familyId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(stored.userId).toBe(user.id);
  });

  it('rotates an active refresh token within the same family and stores the new hash', async () => {
    const oldRaw = 'old-refresh-token-value';
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: sha256(oldRaw),
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      user,
    });
    repo.claimAndCreateReplacement.mockResolvedValue({
      replaced: true,
      token: {} as never,
    });

    const result = await service.rotateRefreshToken(oldRaw);

    expect(repo.findByTokenHash).toHaveBeenCalledWith(sha256(oldRaw));
    expect(result.user).toBe(user);
    expect(result.tokens.refreshToken).not.toBe(oldRaw);
    expect(result.tokens.accessToken).toBeTruthy();
    expect(repo.claimAndCreateReplacement).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenId: TOKEN_ID,
        familyId: FAMILY_ID,
        userId: user.id,
      }),
    );
    const claimArg = repo.claimAndCreateReplacement.mock.calls[0][0];
    expect(claimArg.newTokenHash).toBe(sha256(result.tokens.refreshToken));
    expect(repo.revokeFamily).not.toHaveBeenCalled();
  });

  it('rejects an unknown refresh token', async () => {
    repo.findByTokenHash.mockResolvedValue(null);
    await expect(service.rotateRefreshToken('nope')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('detects reuse of an already-revoked token and revokes the whole family', async () => {
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: 'hash',
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(),
      createdAt: new Date(),
      user,
    });

    let caught: unknown;
    try {
      await service.rotateRefreshToken('reused-token');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UnauthorizedException);
    expect((caught as UnauthorizedException).getResponse()).toMatchObject({
      errorCode: 'REFRESH_TOKEN_REUSED',
    });
    expect(repo.revokeFamily).toHaveBeenCalledWith(FAMILY_ID);
    expect(repo.claimAndCreateReplacement).not.toHaveBeenCalled();
  });

  it('revokes the family if a concurrent rotation already consumed the token', async () => {
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: 'hash',
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      user,
    });
    repo.claimAndCreateReplacement.mockResolvedValue({
      replaced: false,
      token: null,
    });

    await expect(service.rotateRefreshToken('token')).rejects.toMatchObject({
      status: 401,
    });
    expect(repo.revokeFamily).toHaveBeenCalledWith(FAMILY_ID);
  });

  it('rejects expired tokens', async () => {
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: 'hash',
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() - 1_000),
      revokedAt: null,
      createdAt: new Date(),
      user,
    });

    await expect(service.rotateRefreshToken('expired')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(repo.revokeFamily).toHaveBeenCalledWith(FAMILY_ID);
  });

  it('refuses rotation for an inactive user and revokes the family', async () => {
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: 'hash',
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      user: { ...user, isActive: false },
    });

    await expect(service.rotateRefreshToken('token')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repo.revokeFamily).toHaveBeenCalledWith(FAMILY_ID);
  });

  it('revokes the family matching a presented token on logout', async () => {
    repo.findByTokenHash.mockResolvedValue({
      id: TOKEN_ID,
      tokenHash: 'hash',
      familyId: FAMILY_ID,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      user,
    });

    await service.revokeRefreshToken('some-token');

    expect(repo.revokeFamily).toHaveBeenCalledWith(FAMILY_ID);
  });
});
