import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RefreshToken, User } from '../../generated/prisma/client';

export type RefreshTokenWithUser = RefreshToken & { user: User };

export interface ClaimAndReplaceParams {
  tokenId: string;
  familyId: string;
  userId: string;
  newTokenHash: string;
  expiresAt: Date;
}

@Injectable()
export class RefreshTokensRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: {
    tokenHash: string;
    familyId: string;
    userId: string;
    expiresAt: Date;
  }): Promise<RefreshToken> {
    return this.prisma.refreshToken.create({ data });
  }

  findByTokenHash(tokenHash: string): Promise<RefreshTokenWithUser | null> {
    return this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
  }

  /** Revokes every still-active token in a rotation family. */
  async revokeFamily(familyId: string): Promise<number> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  /**
   * Atomically consumes the presented token and creates its replacement.
   * Returns replaced=false if another request already consumed/revoked it,
   * which the caller treats as refresh-token reuse.
   */
  claimAndCreateReplacement(
    params: ClaimAndReplaceParams,
  ): Promise<{ replaced: boolean; token: RefreshToken | null }> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.refreshToken.updateMany({
        where: { id: params.tokenId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count === 0) {
        return { replaced: false, token: null };
      }
      const token = await tx.refreshToken.create({
        data: {
          tokenHash: params.newTokenHash,
          familyId: params.familyId,
          userId: params.userId,
          expiresAt: params.expiresAt,
        },
      });
      return { replaced: true, token };
    });
  }
}
