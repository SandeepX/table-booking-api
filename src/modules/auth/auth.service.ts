import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import { AuthTokenType, Role } from '../../generated/prisma/client';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import { buildPublicImageUrl } from '../../infra/storage/storage.utils';
import { NotificationsService } from '../notifications/notifications.service';
import { toPublicUser, UsersRepository } from '../users/users.repository';
import { AuthTokensRepository } from './auth-tokens.repository';
import { AuthResponseDto, AuthUserDto } from './dto/auth-response.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { GoogleOAuthService } from './google-oauth.service';
import { TokenService } from './token.service';

/**
 * A valid argon2id hash of a random dummy value. Used to equalize password
 * verification time when the email does not exist (avoids user enumeration
 * via timing) without ever matching a user-supplied password.
 */
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$/j29EkKhLP4i4vZqz4GOnw$AYw8JcChtcU37/NNaOIsAr5fyqiMP8E+rInmjF/1Pmg';

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly enforceEmailVerification: boolean;
  private readonly imagePublicBaseUrl: string;
  private readonly imageBucket: string;

  constructor(
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
    private readonly googleOAuth: GoogleOAuthService,
    private readonly authTokens: AuthTokensRepository,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    this.enforceEmailVerification =
      config.get<boolean>('ENFORCE_EMAIL_VERIFICATION', false);
    this.imagePublicBaseUrl = config.get<string>(
      'S3_PUBLIC_URL',
      'http://localhost:9000',
    );
    this.imageBucket = config.get<string>('S3_BUCKET', 'menu-images');
  }

  private publicUser(user: Parameters<typeof toPublicUser>[0]) {
    return toPublicUser(
      user,
      buildPublicImageUrl(this.imagePublicBaseUrl, this.imageBucket, user.imageKey),
    );
  }

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.users.findByEmail(email);
    if (existing) {
      throw new ConflictException('Email is already registered', {
        errorCode: 'EMAIL_TAKEN',
      });
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    let user;
    try {
      user = await this.users.create({
        email,
        name: dto.name,
        phone: dto.phone ?? null,
        passwordHash,
        role: Role.CUSTOMER,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Email is already registered', {
          errorCode: 'EMAIL_TAKEN',
        });
      }
      throw error;
    }

    await this.sendVerificationEmail(
      user.id,
      user.email,
      user.name,
      user.preferredLanguage,
    );

    const tokens = await this.tokens.issueTokens(user);
    return { user: this.publicUser(user), ...tokens };
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.users.findByEmail(email);

    // Always run one argon2 verification so response timing does not reveal
    // whether the email exists.
    const hashToVerify = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordValid = await argon2
      .verify(hashToVerify, dto.password)
      .catch(() => false);

    if (!user || !user.passwordHash || !passwordValid) {
      throw new UnauthorizedException('Invalid email or password', {
        errorCode: 'INVALID_CREDENTIALS',
      });
    }
    if (!user.isActive) {
      throw new ForbiddenException('Account is inactive', {
        errorCode: 'ACCOUNT_INACTIVE',
      });
    }
    if (this.enforceEmailVerification && !user.emailVerifiedAt) {
      throw new ForbiddenException('Please verify your email address first', {
        errorCode: 'EMAIL_NOT_VERIFIED',
      });
    }

    const tokens = await this.tokens.issueTokens(user);
    return { user: this.publicUser(user), ...tokens };
  }

  async refresh(refreshToken: string): Promise<AuthResponseDto> {
    const { user, tokens } =
      await this.tokens.rotateRefreshToken(refreshToken);
    return { user: this.publicUser(user), ...tokens };
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revokeRefreshToken(refreshToken);
  }

  async googleLogin(dto: GoogleLoginDto): Promise<AuthResponseDto> {
    const profile = await this.googleOAuth.verifyIdToken(dto.idToken);
    let user = await this.users.findByGoogleId(profile.googleId);

    if (!user) {
      const existingByEmail = await this.users.findByEmail(profile.email);
      if (existingByEmail) {
        if (
          existingByEmail.googleId &&
          existingByEmail.googleId !== profile.googleId
        ) {
          throw new ConflictException(
            'This email is linked to a different Google account',
            { errorCode: 'GOOGLE_ACCOUNT_CONFLICT' },
          );
        }
        if (!existingByEmail.isActive) {
          throw new ForbiddenException('Account is inactive', {
            errorCode: 'ACCOUNT_INACTIVE',
          });
        }
        if (existingByEmail.googleId === profile.googleId) {
          user = existingByEmail;
        } else {
          try {
            user = await this.users.linkGoogleAccount(
              existingByEmail.id,
              profile.googleId,
            );
          } catch (error) {
            if (isUniqueConstraintError(error)) {
              throw new ConflictException(
                'This email is linked to a different Google account',
                { errorCode: 'GOOGLE_ACCOUNT_CONFLICT' },
              );
            }
            throw error;
          }
        }
      } else {
        try {
          // Google has already verified this email address.
          user = await this.users.create({
            email: profile.email,
            name: profile.name,
            googleId: profile.googleId,
            role: Role.CUSTOMER,
            emailVerifiedAt: new Date(),
          });
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
          // Concurrent first login for the same Google account/email.
          user = await this.users.findByGoogleId(profile.googleId);
          if (!user) {
            const racedByEmail = await this.users.findByEmail(profile.email);
            if (racedByEmail?.googleId && racedByEmail.googleId !== profile.googleId) {
              throw new ConflictException(
                'This email is linked to a different Google account',
                { errorCode: 'GOOGLE_ACCOUNT_CONFLICT' },
              );
            }
            if (racedByEmail) {
              user = await this.users.linkGoogleAccount(
                racedByEmail.id,
                profile.googleId,
              );
            }
          }
          if (!user) throw error;
        }
      }
    }

    if (!user.isActive) {
      throw new ForbiddenException('Account is inactive', {
        errorCode: 'ACCOUNT_INACTIVE',
      });
    }

    if (!user.emailVerifiedAt) {
      await this.users.markEmailVerified(user.id, new Date());
    }

    const tokens = await this.tokens.issueTokens(user);
    return { user: this.publicUser(user), ...tokens };
  }

  /** Sends a password reset link. Always succeeds to avoid email enumeration. */
  async forgotPassword(email: string): Promise<{ message: string }> {
    const normalized = email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalized);
    if (user && user.isActive) {
      await this.issueAuthToken(
        user.id,
        user.email,
        user.name,
        AuthTokenType.PASSWORD_RESET,
        PASSWORD_RESET_TTL_MS,
        (to, name, token) =>
          this.notifications.enqueuePasswordReset(
            to,
            name,
            token,
            user.preferredLanguage,
          ),
      );
    }
    return {
      message:
        'If that email is registered, a password reset link has been sent.',
    };
  }

  /** Sets a new password from a valid, unused reset token. */
  async resetPassword(
    token: string,
    password: string,
  ): Promise<{ message: string }> {
    const now = new Date();
    const stored = await this.authTokens.findValid(
      this.hashToken(token),
      AuthTokenType.PASSWORD_RESET,
      now,
    );
    if (!stored || !stored.user.isActive) {
      throw new BadRequestException('Invalid or expired reset token', {
        errorCode: 'INVALID_RESET_TOKEN',
      });
    }
    const consumed = await this.authTokens.consume(stored.id, now);
    if (!consumed) {
      throw new BadRequestException('Invalid or expired reset token', {
        errorCode: 'INVALID_RESET_TOKEN',
      });
    }

    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
    });
    await this.users.updatePasswordHash(stored.userId, passwordHash);
    await this.authTokens.invalidateActive(
      stored.userId,
      AuthTokenType.PASSWORD_RESET,
      now,
    );
    return { message: 'Password has been reset. Please sign in again.' };
  }

  /** Confirms an email address from a valid, unused verification token. */
  async verifyEmail(token: string): Promise<{ message: string }> {
    const now = new Date();
    const stored = await this.authTokens.findValid(
      this.hashToken(token),
      AuthTokenType.EMAIL_VERIFICATION,
      now,
    );
    if (!stored) {
      throw new BadRequestException('Invalid or expired verification token', {
        errorCode: 'INVALID_VERIFICATION_TOKEN',
      });
    }
    const consumed = await this.authTokens.consume(stored.id, now);
    if (!consumed) {
      throw new BadRequestException('Invalid or expired verification token', {
        errorCode: 'INVALID_VERIFICATION_TOKEN',
      });
    }
    await this.users.markEmailVerified(stored.userId, now);
    return { message: 'Email address verified.' };
  }

  /** Sends a fresh verification link. Always succeeds to avoid enumeration. */
  async resendVerification(email: string): Promise<{ message: string }> {
    const normalized = email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalized);
    if (user && user.isActive && !user.emailVerifiedAt) {
      await this.sendVerificationEmail(
        user.id,
        user.email,
        user.name,
        user.preferredLanguage,
      );
    }
    return {
      message:
        'If that email needs verification, a new verification link has been sent.',
    };
  }

  async getMe(userId: string): Promise<AuthUserDto> {
    const user = await this.users.findPublicById(userId);
    if (!user) {
      throw new UnauthorizedException('User no longer exists', {
        errorCode: 'USER_NOT_FOUND',
      });
    }
    if (!user.isActive) {
      throw new ForbiddenException('Account is inactive', {
        errorCode: 'ACCOUNT_INACTIVE',
      });
    }
    return user;
  }

  private async sendVerificationEmail(
    userId: string,
    email: string,
    name: string,
    language?: string,
  ): Promise<void> {
    await this.issueAuthToken(
      userId,
      email,
      name,
      AuthTokenType.EMAIL_VERIFICATION,
      EMAIL_VERIFICATION_TTL_MS,
      (to, recipientName, token) =>
        this.notifications.enqueueEmailVerification(
          to,
          recipientName,
          token,
          language,
        ),
    );
  }

  private async issueAuthToken(
    userId: string,
    email: string,
    name: string,
    type: AuthTokenType,
    ttlMs: number,
    enqueue: (to: string, name: string, token: string) => Promise<void>,
  ): Promise<void> {
    const now = new Date();
    await this.authTokens.invalidateActive(userId, type, now);
    const rawToken = randomBytes(32).toString('base64url');
    await this.authTokens.create({
      type,
      tokenHash: this.hashToken(rawToken),
      userId,
      expiresAt: new Date(now.getTime() + ttlMs),
    });
    try {
      await enqueue(email, name, rawToken);
    } catch (error) {
      // Email delivery is queued; a queue failure must not fail registration
      // or leak whether an account exists.
      this.logger.error(
        `Failed to enqueue ${type} email: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
