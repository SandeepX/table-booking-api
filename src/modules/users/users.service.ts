import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { Role } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ImageStorageService, ImageUploadFile } from '../../infra/storage/image-storage.service';
import { PublicUser, UsersRepository } from './users.repository';

@Injectable()
export class UsersService {
  constructor(
    private readonly users: UsersRepository,
    private readonly images: ImageStorageService,
  ) {}

  async getMe(userId: string): Promise<PublicUser> {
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

  async uploadImage(
    userId: string,
    file: ImageUploadFile | undefined,
    replace: boolean,
  ): Promise<PublicUser> {
    await this.getMe(userId);
    const existing = await this.users.findById(userId);
    if (!existing) {
      throw new UnauthorizedException('User no longer exists', {
        errorCode: 'USER_NOT_FOUND',
      });
    }
    if (!replace && existing.imageKey) {
      throw new ConflictException('Profile already has an image', {
        errorCode: 'IMAGE_ALREADY_EXISTS',
      });
    }
    const newKey = await this.images.store('users', file);
    let updated: PublicUser;
    try {
      updated = await this.users.updateImageKey(userId, newKey);
    } catch (error) {
      await this.images.remove(newKey);
      throw error;
    }
    if (existing.imageKey) await this.images.remove(existing.imageKey);
    return updated;
  }

  async deleteImage(userId: string): Promise<void> {
    await this.getMe(userId);
    const existing = await this.users.findById(userId);
    if (!existing) {
      throw new UnauthorizedException('User no longer exists', {
        errorCode: 'USER_NOT_FOUND',
      });
    }
    if (!existing.imageKey) {
      throw new NotFoundException('Profile has no image', {
        errorCode: 'IMAGE_NOT_FOUND',
      });
    }
    await this.users.updateImageKey(userId, null);
    await this.images.remove(existing.imageKey);
  }

  async updateMe(userId: string, dto: UpdateProfileDto): Promise<PublicUser> {
    await this.getMe(userId);

    if (
      dto.name === undefined &&
      dto.phone === undefined &&
      dto.preferredLanguage === undefined
    ) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }

    return this.users.updateProfile(userId, {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone ?? null } : {}),
      ...(dto.preferredLanguage !== undefined
        ? { preferredLanguage: dto.preferredLanguage }
        : {}),
    });
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<void> {
    const user = await this.users.findById(userId);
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

    if (user.passwordHash) {
      if (!dto.currentPassword) {
        throw new BadRequestException(
          'currentPassword is required to change an existing password',
          { errorCode: 'CURRENT_PASSWORD_REQUIRED' },
        );
      }
      const valid = await argon2
        .verify(user.passwordHash, dto.currentPassword)
        .catch(() => false);
      if (!valid) {
        throw new BadRequestException('Current password is incorrect', {
          errorCode: 'INVALID_CURRENT_PASSWORD',
        });
      }
    }

    const passwordHash = await argon2.hash(dto.newPassword, {
      type: argon2.argon2id,
    });
    await this.users.updatePasswordHash(userId, passwordHash);
  }

  async list(query: ListUsersQueryDto): Promise<PaginatedResult<PublicUser>> {
    const { page, limit, skip, take } = getPaginationParams(query);
    const { users, total } = await this.users.list({
      skip,
      take,
      role: query.role,
      isActive: query.isActive,
      search: query.search,
    });
    return buildPaginatedResult(users, total, page, limit);
  }

  async getById(id: string): Promise<PublicUser> {
    const user = await this.users.findPublicById(id);
    if (!user) {
      throw new NotFoundException('User not found', {
        errorCode: 'USER_NOT_FOUND',
      });
    }
    return user;
  }

  async adminUpdate(
    id: string,
    dto: AdminUpdateUserDto,
    actor: AuthenticatedUser,
  ): Promise<PublicUser> {
    this.assertHasChanges(dto);

    const target = await this.users.findById(id);
    if (!target) {
      throw new NotFoundException('User not found', {
        errorCode: 'USER_NOT_FOUND',
      });
    }

    if (target.id === actor.id) {
      if (dto.role !== undefined && dto.role !== target.role) {
        throw new BadRequestException('You cannot change your own role', {
          errorCode: 'SELF_ROLE_CHANGE_NOT_ALLOWED',
        });
      }
      if (dto.isActive === false) {
        throw new BadRequestException('You cannot deactivate your own account', {
          errorCode: 'SELF_DEACTIVATION_NOT_ALLOWED',
        });
      }
    }

    const remainingRole = dto.role ?? target.role;
    const remainingActive = dto.isActive ?? target.isActive;
    if (
      target.role === Role.ADMIN &&
      target.isActive &&
      !(remainingRole === Role.ADMIN && remainingActive)
    ) {
      const activeAdmins = await this.users.countActiveAdmins();
      if (activeAdmins <= 1) {
        throw new ConflictException('At least one active admin is required', {
          errorCode: 'LAST_ADMIN',
        });
      }
    }

    return this.users.adminUpdate(id, {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone ?? null } : {}),
      ...(dto.role !== undefined ? { role: dto.role } : {}),
      ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });
  }

  async deactivate(id: string, actor: AuthenticatedUser): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException('You cannot deactivate your own account', {
        errorCode: 'SELF_DEACTIVATION_NOT_ALLOWED',
      });
    }

    const target = await this.users.findById(id);
    if (!target) {
      throw new NotFoundException('User not found', {
        errorCode: 'USER_NOT_FOUND',
      });
    }
    if (!target.isActive) return; // idempotent soft delete

    if (target.role === Role.ADMIN) {
      const activeAdmins = await this.users.countActiveAdmins();
      if (activeAdmins <= 1) {
        throw new ConflictException('At least one active admin is required', {
          errorCode: 'LAST_ADMIN',
        });
      }
    }

    await this.users.deactivate(id);
  }

  private assertHasChanges(dto: AdminUpdateUserDto): void {
    const hasChanges =
      dto.name !== undefined ||
      dto.phone !== undefined ||
      dto.role !== undefined ||
      dto.branchId !== undefined ||
      dto.isActive !== undefined;
    if (!hasChanges) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }
  }
}
