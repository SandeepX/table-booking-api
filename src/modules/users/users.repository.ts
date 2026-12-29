import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Prisma, Role, User } from '../../generated/prisma/client';

export const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  phone: true,
  role: true,
  branchId: true,
  isActive: true,
  preferredLanguage: true,
  noShowCount: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type PublicUserRow = Prisma.UserGetPayload<{
  select: typeof PUBLIC_USER_SELECT;
}>;

export interface PublicUser extends PublicUserRow {
  /** True when the customer has reached the repeat no-show threshold. */
  repeatNoShow: boolean;
}

export function fromPublicUserRow(row: PublicUserRow, threshold: number): PublicUser {
  return { ...row, repeatNoShow: row.noShowCount >= threshold };
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    role: user.role,
    branchId: user.branchId,
    isActive: user.isActive,
    preferredLanguage: user.preferredLanguage,
    noShowCount: user.noShowCount,
    repeatNoShow: user.noShowCount >= 2,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export interface CreateUserData {
  email: string;
  name: string;
  passwordHash?: string | null;
  googleId?: string | null;
  phone?: string | null;
  role?: Role;
  branchId?: string | null;
  emailVerifiedAt?: Date | null;
}

export interface UpdateProfileData {
  name?: string;
  phone?: string | null;
  preferredLanguage?: string;
}

export interface AdminUpdateUserData extends UpdateProfileData {
  role?: Role;
  branchId?: string | null;
  isActive?: boolean;
}

export interface ListUsersParams {
  skip: number;
  take: number;
  role?: Role;
  isActive?: boolean;
  search?: string;
}

@Injectable()
export class UsersRepository {
  private readonly noShowThreshold: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.noShowThreshold = config.get<number>('NO_SHOW_FLAG_THRESHOLD', 2);
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findByGoogleId(googleId: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { googleId } });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findPublicById(id: string): Promise<PublicUser | null> {
    const row = await this.prisma.user.findUnique({
      where: { id },
      select: PUBLIC_USER_SELECT,
    });
    return row ? fromPublicUserRow(row, this.noShowThreshold) : null;
  }

  create(data: CreateUserData): Promise<User> {
    return this.prisma.user.create({
      data: {
        email: data.email,
        name: data.name,
        passwordHash: data.passwordHash ?? null,
        googleId: data.googleId ?? null,
        phone: data.phone ?? null,
        role: data.role ?? Role.CUSTOMER,
        branchId: data.branchId ?? null,
        emailVerifiedAt: data.emailVerifiedAt ?? null,
      },
    });
  }

  /** Marks the email as verified if it is not verified yet. */
  async markEmailVerified(id: string, now: Date): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
  }

  linkGoogleAccount(id: string, googleId: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { googleId },
    });
  }

  async updateProfile(id: string, data: UpdateProfileData): Promise<PublicUser> {
    const row = await this.prisma.user.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.preferredLanguage !== undefined
          ? { preferredLanguage: data.preferredLanguage }
          : {}),
      },
      select: PUBLIC_USER_SELECT,
    });
    return fromPublicUserRow(row, this.noShowThreshold);
  }

  /** Updates the password hash and revokes every refresh token for the user. */
  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async list(params: ListUsersParams): Promise<{
    users: PublicUser[];
    total: number;
  }> {
    const where: Prisma.UserWhereInput = {
      ...(params.role !== undefined ? { role: params.role } : {}),
      ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      ...(params.search
        ? {
            OR: [
              { email: { contains: params.search, mode: 'insensitive' } },
              { name: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PUBLIC_USER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      users: users.map((row) => fromPublicUserRow(row, this.noShowThreshold)),
      total,
    };
  }

  countActiveAdmins(): Promise<number> {
    return this.prisma.user.count({
      where: { role: Role.ADMIN, isActive: true },
    });
  }

  /**
   * Admin update. Deactivation revokes all refresh tokens in the same
   * transaction so the user cannot mint new access tokens.
   */
  async adminUpdate(id: string, data: AdminUpdateUserData): Promise<PublicUser> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.phone !== undefined ? { phone: data.phone } : {}),
          ...(data.preferredLanguage !== undefined
            ? { preferredLanguage: data.preferredLanguage }
            : {}),
          ...(data.role !== undefined ? { role: data.role } : {}),
          ...(data.branchId !== undefined ? { branchId: data.branchId } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
        select: PUBLIC_USER_SELECT,
      });
      if (data.isActive === false) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return fromPublicUserRow(updated, this.noShowThreshold);
    });
  }

  /** Soft-deletes a user (isActive=false) and revokes all refresh tokens. */
  async deactivate(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { isActive: false },
      });
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }
}
