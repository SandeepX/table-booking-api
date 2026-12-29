import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import { Branch, Role } from '../../generated/prisma/client';
import { BranchesRepository } from './branches.repository';
import { CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly branches: BranchesRepository) {}

  list(includeInactive: boolean): Promise<Branch[]> {
    return this.branches.list().then((rows) =>
      includeInactive ? rows : rows.filter((branch) => branch.isActive),
    );
  }

  async getById(id: string): Promise<Branch> {
    const branch = await this.branches.findById(id);
    if (!branch) {
      throw new NotFoundException('Branch not found', {
        errorCode: 'BRANCH_NOT_FOUND',
      });
    }
    return branch;
  }

  /**
   * Resolves the branch id for a request. Uses the given branch (must be
   * active), or the default branch when omitted.
   */
  async resolveBranchId(branchId?: string): Promise<string> {
    if (branchId) {
      const branch = await this.branches.findById(branchId);
      if (!branch || !branch.isActive) {
        throw new NotFoundException('Branch not found', {
          errorCode: 'BRANCH_NOT_FOUND',
        });
      }
      return branch.id;
    }
    const fallback = await this.branches.findDefault();
    if (!fallback) {
      throw new BadRequestException('No active branch is configured', {
        errorCode: 'BRANCH_NOT_CONFIGURED',
      });
    }
    return fallback.id;
  }

  /**
   * Branch isolation for STAFF accounts. Admins and customers are not
   * restricted here; staff must have a home branch and may only name it.
   */
  assertStaffBranch(
    actor: Pick<AuthenticatedUser, 'role' | 'branchId'>,
    requestedBranchId?: string | null,
  ): void {
    if (actor.role !== Role.STAFF) return;
    if (!actor.branchId) {
      throw new ForbiddenException(
        'Staff account is not assigned to a branch',
        { errorCode: 'STAFF_NO_BRANCH' },
      );
    }
    if (requestedBranchId && requestedBranchId !== actor.branchId) {
      throw new ForbiddenException(
        'You can only access your assigned branch',
        { errorCode: 'BRANCH_FORBIDDEN' },
      );
    }
  }

  /**
   * Resolves the branch for the request, forcing staff to their home branch.
   * Rejects a staff request that names a different branch.
   */
  async resolveAccessibleBranchId(
    actor: Pick<AuthenticatedUser, 'role' | 'branchId'>,
    requestedBranchId?: string,
  ): Promise<string> {
    this.assertStaffBranch(actor, requestedBranchId);
    if (actor.role === Role.STAFF) {
      return this.resolveBranchId(actor.branchId ?? undefined);
    }
    return this.resolveBranchId(requestedBranchId);
  }

  async create(dto: CreateBranchDto): Promise<Branch> {
    const name = dto.name.trim();
    if (await this.branches.findByNameInsensitive(name)) {
      throw new ConflictException('A branch with this name already exists', {
        errorCode: 'BRANCH_NAME_TAKEN',
      });
    }
    try {
      return await this.branches.create({
        name,
        address: dto.address?.trim() || null,
        phone: dto.phone?.trim() || null,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('A branch with this name already exists', {
          errorCode: 'BRANCH_NAME_TAKEN',
        });
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateBranchDto): Promise<Branch> {
    await this.getById(id);
    if (
      dto.name === undefined &&
      dto.address === undefined &&
      dto.phone === undefined &&
      dto.isActive === undefined
    ) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }
    if (dto.name !== undefined) {
      const duplicate = await this.branches.findByNameInsensitive(dto.name.trim(), id);
      if (duplicate) {
        throw new ConflictException('A branch with this name already exists', {
          errorCode: 'BRANCH_NAME_TAKEN',
        });
      }
    }
    return this.branches.update(id, {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.address !== undefined ? { address: dto.address?.trim() || null } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });
  }
}
