import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { CompleteRefundDto } from './dto/complete-refund.dto';
import {
  ListRefundsQueryDto,
  RefundStatusFilter,
} from './dto/refund-query.dto';
import { RefundQueueItem, PaymentsRepository } from './payments.repository';
import { AuditService } from '../audit/audit.service';

/**
 * Staff-facing refund queue for cancelled paid bookings. Refunds are fulfilled
 * manually at the payment gateway; this service records eligibility on cancel
 * and lets staff mark a pending refund as processed.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly payments: PaymentsRepository,
    private readonly audit: AuditService,
  ) {}

  list(
    query: ListRefundsQueryDto,
  ): Promise<PaginatedResult<RefundQueueItem>> {
    const pagination = getPaginationParams(query);
    const status: RefundStatusFilter = query.status ?? 'PENDING';
    return this.payments
      .listRefunds(status, pagination)
      .then(({ data, total }) =>
        buildPaginatedResult(data, total, pagination.page, pagination.limit),
      );
  }

  async complete(
    paymentId: string,
    dto: CompleteRefundDto,
    actor: AuthenticatedUser,
  ): Promise<RefundQueueItem> {
    const updated = await this.payments.completeRefund(
      paymentId,
      actor.id,
      new Date(),
      dto.reference ?? null,
      dto.note ?? null,
    );
    if (!updated) {
      const existing = await this.payments.findByIdWithBooking(paymentId);
      if (!existing) {
        throw new NotFoundException('Payment not found', {
          errorCode: 'PAYMENT_NOT_FOUND',
        });
      }
      throw new ConflictException(
        `Payment refund status is ${existing.refundStatus}; only PENDING refunds can be completed`,
        { errorCode: 'REFUND_NOT_PENDING' },
      );
    }
    await this.audit.record({
      actorId: actor.id,
      action: 'REFUND_COMPLETED',
      entityType: 'PAYMENT',
      entityId: paymentId,
      bookingId: updated.bookingId,
      branchId: updated.booking.table.branchId,
      metadata: {
        paymentId,
        provider: updated.provider,
        amountPaisa: updated.refundAmountPaisa ?? updated.amountPaisa,
        reference: dto.reference ?? null,
        note: dto.note ?? null,
        bookingId: updated.bookingId,
      },
    });
    return updated;
  }
}
