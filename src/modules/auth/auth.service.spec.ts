import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { Role, User } from '../../generated/prisma/client';
import { UsersRepository } from '../users/users.repository';
import { AuthService } from './auth.service';
import { GoogleOAuthService } from './google-oauth.service';
import { TokenService } from './token.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const baseUser: User = {
  id: USER_ID,
  email: 'customer@example.com',
  passwordHash: '$argon2id$stored-hash',
  googleId: null,
  name: 'Test Customer',
  phone: null,
  role: Role.CUSTOMER,
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const issuedTokens = {
  accessToken: 'access-token',
  tokenType: 'Bearer' as const,
  expiresIn: 900,
  refreshToken: 'refresh-token',
  refreshTokenExpiresAt: new Date('2026-01-08T00:00:00.000Z'),
};

function makeUsers() {
  return {
    findByEmail: jest.fn(),
    findByGoogleId: jest.fn(),
    findById: jest.fn(),
    findPublicById: jest.fn(),
    create: jest.fn(),
    linkGoogleAccount: jest.fn(),
  } as unknown as jest.Mocked<UsersRepository>;
}

function makeTokens() {
  return {
    issueTokens: jest.fn(),
    rotateRefreshToken: jest.fn(),
    revokeRefreshToken: jest.fn(),
  } as unknown as jest.Mocked<TokenService>;
}

function makeGoogle() {
  return {
    verifyIdToken: jest.fn(),
  } as unknown as jest.Mocked<GoogleOAuthService>;
}

describe('AuthService', () => {
  let users: jest.Mocked<UsersRepository>;
  let tokens: jest.Mocked<TokenService>;
  let google: jest.Mocked<GoogleOAuthService>;
  let service: AuthService;

  beforeEach(() => {
    users = makeUsers();
    tokens = makeTokens();
    google = makeGoogle();
    service = new AuthService(users, tokens, google);
    jest.restoreAllMocks();
  });

  describe('register', () => {
    it('normalizes email, hashes the password with argon2id and returns tokens + public user', async () => {
      const hashSpy = jest
        .spyOn(argon2, 'hash')
        .mockResolvedValue('$argon2id$hashed-password');
      users.findByEmail.mockResolvedValue(null);
      users.create.mockResolvedValue(baseUser);
      tokens.issueTokens.mockResolvedValue(issuedTokens);

      const result = await service.register({
        email: '  Customer@Example.COM ',
        password: 'StrongPass123!',
        name: 'Test Customer',
      });

      expect(hashSpy).toHaveBeenCalledWith('StrongPass123!', {
        type: argon2.argon2id,
      });
      expect(users.findByEmail).toHaveBeenCalledWith('customer@example.com');
      expect(users.create).toHaveBeenCalledWith({
        email: 'customer@example.com',
        name: 'Test Customer',
        phone: null,
        passwordHash: '$argon2id$hashed-password',
        role: Role.CUSTOMER,
      });
      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');
      expect(result.user).not.toHaveProperty('passwordHash');
    });

    it('rejects a duplicate email with 409 EMAIL_TAKEN', async () => {
      users.findByEmail.mockResolvedValue(baseUser);

      await expect(
        service.register({
          email: 'customer@example.com',
          password: 'StrongPass123!',
          name: 'Test Customer',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'EMAIL_TAKEN' },
      });
      expect(users.create).not.toHaveBeenCalled();
    });

    it('maps a racing unique violation to 409 EMAIL_TAKEN', async () => {
      users.findByEmail.mockResolvedValue(null);
      jest.spyOn(argon2, 'hash').mockResolvedValue('$argon2id$hashed');
      users.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.register({
          email: 'customer@example.com',
          password: 'StrongPass123!',
          name: 'Test Customer',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('login', () => {
    it('returns tokens for valid credentials', async () => {
      users.findByEmail.mockResolvedValue(baseUser);
      jest.spyOn(argon2, 'verify').mockResolvedValue(true);
      tokens.issueTokens.mockResolvedValue(issuedTokens);

      const result = await service.login({
        email: 'CUSTOMER@example.com',
        password: 'StrongPass123!',
      });

      expect(users.findByEmail).toHaveBeenCalledWith('customer@example.com');
      expect(result.user.email).toBe('customer@example.com');
      expect(result.accessToken).toBe('access-token');
    });

    it('returns a generic 401 for unknown email or wrong password', async () => {
      users.findByEmail.mockResolvedValue(null);
      jest.spyOn(argon2, 'verify').mockResolvedValue(false);

      await expect(
        service.login({
          email: 'nobody@example.com',
          password: 'wrong-password',
        }),
      ).rejects.toMatchObject({
        status: 401,
        response: { errorCode: 'INVALID_CREDENTIALS' },
      });

      users.findByEmail.mockResolvedValue(baseUser);
      await expect(
        service.login({
          email: 'customer@example.com',
          password: 'wrong-password',
        }),
      ).rejects.toMatchObject({
        status: 401,
        response: { errorCode: 'INVALID_CREDENTIALS' },
      });
    });

    it('rejects valid credentials for an inactive account with 403', async () => {
      users.findByEmail.mockResolvedValue({ ...baseUser, isActive: false });
      jest.spyOn(argon2, 'verify').mockResolvedValue(true);

      await expect(
        service.login({
          email: 'customer@example.com',
          password: 'StrongPass123!',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tokens.issueTokens).not.toHaveBeenCalled();
    });
  });

  describe('refresh and logout', () => {
    it('returns rotated tokens for the user', async () => {
      tokens.rotateRefreshToken.mockResolvedValue({
        user: baseUser,
        tokens: { ...issuedTokens, refreshToken: 'new-refresh' },
      });

      const result = await service.refresh('old-refresh');

      expect(result.refreshToken).toBe('new-refresh');
      expect(result.user.email).toBe('customer@example.com');
    });

    it('delegates logout to revoke the token family', async () => {
      await service.logout('refresh-token');
      expect(tokens.revokeRefreshToken).toHaveBeenCalledWith('refresh-token');
    });
  });

  describe('googleLogin', () => {
    const profile = {
      googleId: 'google-sub-123',
      email: 'new@example.com',
      name: 'Google User',
    };

    it('creates a customer for a first-time Google login', async () => {
      google.verifyIdToken.mockResolvedValue(profile);
      users.findByGoogleId.mockResolvedValue(null);
      users.findByEmail.mockResolvedValue(null);
      users.create.mockResolvedValue({
        ...baseUser,
        email: 'new@example.com',
        passwordHash: null,
        googleId: 'google-sub-123',
        name: 'Google User',
      });
      tokens.issueTokens.mockResolvedValue(issuedTokens);

      const result = await service.googleLogin({ idToken: 'google-id-token' });

      expect(users.create).toHaveBeenCalledWith({
        email: 'new@example.com',
        name: 'Google User',
        googleId: 'google-sub-123',
        role: Role.CUSTOMER,
      });
      expect(result.user.email).toBe('new@example.com');
      expect(result.accessToken).toBe('access-token');
    });

    it('links Google to an existing email/password account', async () => {
      google.verifyIdToken.mockResolvedValue({
        ...profile,
        email: baseUser.email,
      });
      users.findByGoogleId.mockResolvedValue(null);
      users.findByEmail.mockResolvedValue(baseUser);
      users.linkGoogleAccount.mockResolvedValue({
        ...baseUser,
        googleId: 'google-sub-123',
      });
      tokens.issueTokens.mockResolvedValue(issuedTokens);

      await service.googleLogin({ idToken: 'google-id-token' });

      expect(users.linkGoogleAccount).toHaveBeenCalledWith(
        USER_ID,
        'google-sub-123',
      );
      expect(users.create).not.toHaveBeenCalled();
    });

    it('rejects linking when the email belongs to another Google account', async () => {
      google.verifyIdToken.mockResolvedValue({
        ...profile,
        email: baseUser.email,
      });
      users.findByGoogleId.mockResolvedValue(null);
      users.findByEmail.mockResolvedValue({
        ...baseUser,
        googleId: 'another-google-sub',
      });

      await expect(
        service.googleLogin({ idToken: 'google-id-token' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'GOOGLE_ACCOUNT_CONFLICT' },
      });
    });

    it('rejects an inactive linked user', async () => {
      google.verifyIdToken.mockResolvedValue(profile);
      users.findByGoogleId.mockResolvedValue({
        ...baseUser,
        googleId: 'google-sub-123',
        isActive: false,
      });

      await expect(
        service.googleLogin({ idToken: 'google-id-token' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('getMe', () => {
    it('returns the public profile', async () => {
      const publicUser = {
        id: USER_ID,
        email: 'customer@example.com',
        name: 'Test Customer',
        phone: null,
        role: Role.CUSTOMER,
        isActive: true,
        createdAt: baseUser.createdAt,
        updatedAt: baseUser.updatedAt,
      };
      users.findPublicById.mockResolvedValue(publicUser);

      await expect(service.getMe(USER_ID)).resolves.toEqual(publicUser);
    });

    it('rejects missing users with 401', async () => {
      users.findPublicById.mockResolvedValue(null);
      await expect(service.getMe(USER_ID)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects inactive users with 403', async () => {
      users.findPublicById.mockResolvedValue({
        id: USER_ID,
        email: 'customer@example.com',
        name: 'Test Customer',
        phone: null,
        role: Role.CUSTOMER,
        isActive: false,
        createdAt: baseUser.createdAt,
        updatedAt: baseUser.updatedAt,
      });
      await expect(service.getMe(USER_ID)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
