import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Prisma, Role } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BranchesService } from '../branches/branches.service';
import {
  AuditAction,
  ListAuditLogsQueryDto,
} from './dto/list-audit-logs-query.dto';

export interface RecordAuditInput {
  actorId?: string | null;
  action: AuditAction;
  entityType: 'BOOKING' | 'PAYMENT';
  entityId: string;
  bookingId?: string | null;
  branchId?: string | null;
  metadata?: Record<string, unknown>;
}

export const AUDIT_INCLUDE = {
  actor: { select: { id: true, name: true, email: true, role: true } },
  booking: {
    select: {
      id: true,
      status: true,
      startsAt: true,
      endsAt: true,
      partySize: true,
      table: { select: { id: true, name: true, branchId: true } },
    },
  },
} satisfies Prisma.AuditLogInclude;

export type AuditLogWithRelations = Prisma.AuditLogGetPayload<{
  include: typeof AUDIT_INCLUDE;
}>;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
  ) {}

  /**
   * Writes an audit row. Audit failures are logged and never fail the
   * booking/payment action that already committed.
   */
  async record(input: RecordAuditInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: input.actorId ?? null,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId,
          bookingId: input.bookingId ?? null,
          branchId: input.branchId ?? null,
          ...(input.metadata !== undefined
            ? { metadata: input.metadata as Prisma.InputJsonValue }
            : {}),
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to write audit log ${input.action} for ${input.entityId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  async list(
    query: ListAuditLogsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedResult<AuditLogWithRelations>> {
    const from = query.from
      ? new Date(`${query.from}T00:00:00.000+05:45`)
      : undefined;
    const to = query.to
      ? new Date(new Date(`${query.to}T00:00:00.000+05:45`).getTime() + 86_400_000)
      : undefined;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('from must be before or equal to to', {
        errorCode: 'INVALID_DATE_RANGE',
      });
    }

    let branchId = query.branchId;
    if (actor.role === Role.STAFF) {
      this.branches.assertStaffBranch(actor, query.branchId);
      branchId = actor.branchId ?? undefined;
    }

    const { page, limit, skip, take } = getPaginationParams(query);
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(branchId ? { branchId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lt: to } : {}),
            },
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        include: AUDIT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return buildPaginatedResult(data, total, page, limit);
  }
}
