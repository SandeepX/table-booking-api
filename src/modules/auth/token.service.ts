import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User } from '../../generated/prisma/client';
import { RefreshTokensRepository } from './refresh-tokens.repository';

export interface IssuedTokens {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

interface AccessTokenClaims {
  sub: string;
  email: string;
  role: User['role'];
  branchId: string | null;
  type: 'access';
}

@Injectable()
export class TokenService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlDays: number;

  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly refreshTokens: RefreshTokensRepository,
  ) {
    this.accessTtlSeconds = this.config.get<number>(
      'JWT_ACCESS_TTL_SECONDS',
      900,
    );
    this.refreshTtlDays = this.config.get<number>('REFRESH_TOKEN_TTL_DAYS', 7);
  }

  /** Issues an access JWT + a new refresh token in a brand-new family. */
  issueTokens(user: User): Promise<IssuedTokens> {
    return this.createSession(user, randomUUID());
  }

  /**
   * Rotates a refresh token: consumes the presented token and returns a new
   * token pair in the same family. A revoked/already-rotated token indicates
   * reuse (theft or replay), so the entire family is revoked.
   */
  async rotateRefreshToken(
    rawRefreshToken: string,
  ): Promise<{ user: User; tokens: IssuedTokens }> {
    const tokenHash = this.hashToken(rawRefreshToken);
    const stored = await this.refreshTokens.findByTokenHash(tokenHash);

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token', {
        errorCode: 'INVALID_REFRESH_TOKEN',
      });
    }

    if (stored.revokedAt) {
      await this.refreshTokens.revokeFamily(stored.familyId);
      throw new UnauthorizedException(
        'Refresh token reuse detected; session has been revoked',
        { errorCode: 'REFRESH_TOKEN_REUSED' },
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await this.refreshTokens.revokeFamily(stored.familyId);
      throw new UnauthorizedException('Refresh token has expired', {
        errorCode: 'REFRESH_TOKEN_EXPIRED',
      });
    }

    const user = stored.user;
    if (!user.isActive) {
      await this.refreshTokens.revokeFamily(stored.familyId);
      throw new ForbiddenException('Account is inactive', {
        errorCode: 'ACCOUNT_INACTIVE',
      });
    }

    const newRawToken = this.generateRefreshToken();
    const refreshTokenExpiresAt = this.refreshExpiry();
    const result = await this.refreshTokens.claimAndCreateReplacement({
      tokenId: stored.id,
      familyId: stored.familyId,
      userId: stored.userId,
      newTokenHash: this.hashToken(newRawToken),
      expiresAt: refreshTokenExpiresAt,
    });

    if (!result.replaced) {
      // Another request consumed this token between our read and update:
      // treat it as reuse and revoke the family (outside the rolled-back tx).
      await this.refreshTokens.revokeFamily(stored.familyId);
      throw new UnauthorizedException(
        'Refresh token reuse detected; session has been revoked',
        { errorCode: 'REFRESH_TOKEN_REUSED' },
      );
    }

    const accessToken = await this.signAccessToken(user);
    return {
      user,
      tokens: {
        accessToken,
        tokenType: 'Bearer',
        expiresIn: this.accessTtlSeconds,
        refreshToken: newRawToken,
        refreshTokenExpiresAt,
      },
    };
  }

  /** Revokes the whole refresh-token family for the presented token. */
  async revokeRefreshToken(rawRefreshToken: string): Promise<void> {
    const stored = await this.refreshTokens.findByTokenHash(
      this.hashToken(rawRefreshToken),
    );
    if (stored) {
      await this.refreshTokens.revokeFamily(stored.familyId);
    }
  }

  private async createSession(
    user: User,
    familyId: string,
  ): Promise<IssuedTokens> {
    const rawRefreshToken = this.generateRefreshToken();
    const refreshTokenExpiresAt = this.refreshExpiry();
    await this.refreshTokens.create({
      tokenHash: this.hashToken(rawRefreshToken),
      familyId,
      userId: user.id,
      expiresAt: refreshTokenExpiresAt,
    });
    const accessToken = await this.signAccessToken(user);
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: this.accessTtlSeconds,
      refreshToken: rawRefreshToken,
      refreshTokenExpiresAt,
    };
  }

  private signAccessToken(user: User): Promise<string> {
    const payload: AccessTokenClaims = {
      sub: user.id,
      email: user.email,
      role: user.role,
      branchId: user.branchId ?? null,
      type: 'access',
    };
    return this.jwtService.signAsync(payload, {
      expiresIn: this.accessTtlSeconds,
    });
  }

  private generateRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
