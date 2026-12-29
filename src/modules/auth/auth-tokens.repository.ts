import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuthToken, AuthTokenType, User } from '../../generated/prisma/client';

export type AuthTokenWithUser = AuthToken & { user: User };

export interface CreateAuthTokenData {
  type: AuthTokenType;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
}

@Injectable()
export class AuthTokensRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: CreateAuthTokenData): Promise<AuthToken> {
    return this.prisma.authToken.create({ data });
  }

  /** Finds a still-usable token of the given type by its hash. */
  findValid(
    tokenHash: string,
    type: AuthTokenType,
    now: Date,
  ): Promise<AuthTokenWithUser | null> {
    return this.prisma.authToken.findFirst({
      where: {
        tokenHash,
        type,
        usedAt: null,
        expiresAt: { gt: now },
      },
      include: { user: true },
    });
  }

  /** Atomically consumes a token; returns false if it was already used. */
  async consume(id: string, now: Date): Promise<boolean> {
    const result = await this.prisma.authToken.updateMany({
      where: { id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    return result.count > 0;
  }

  /** Marks every active token of a type for the user as used (superseded). */
  async invalidateActive(
    userId: string,
    type: AuthTokenType,
    now: Date,
  ): Promise<void> {
    await this.prisma.authToken.updateMany({
      where: { userId, type, usedAt: null },
      data: { usedAt: now },
    });
  }
}
