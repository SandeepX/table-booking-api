import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { Role } from '../../generated/prisma/client';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import { toPublicUser, UsersRepository } from '../users/users.repository';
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

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
    private readonly googleOAuth: GoogleOAuthService,
  ) {}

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

    const tokens = await this.tokens.issueTokens(user);
    return { user: toPublicUser(user), ...tokens };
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

    const tokens = await this.tokens.issueTokens(user);
    return { user: toPublicUser(user), ...tokens };
  }

  async refresh(refreshToken: string): Promise<AuthResponseDto> {
    const { user, tokens } =
      await this.tokens.rotateRefreshToken(refreshToken);
    return { user: toPublicUser(user), ...tokens };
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
          user = await this.users.create({
            email: profile.email,
            name: profile.name,
            googleId: profile.googleId,
            role: Role.CUSTOMER,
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

    const tokens = await this.tokens.issueTokens(user);
    return { user: toPublicUser(user), ...tokens };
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
}
