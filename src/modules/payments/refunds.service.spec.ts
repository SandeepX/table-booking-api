import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { PaymentStatus, RefundStatus } from '../../generated/prisma/client';
import { PaymentsRepository } from './payments.repository';
import { RefundsService } from './refunds.service';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';
const STAFF_ID = '55555555-5555-4555-8555-555555555555';

const staffActor: AuthenticatedUser = {
  id: STAFF_ID,
  email: 'staff@example.com',
  role: 'STAFF',
};

function makeRepo() {
  return {
    listRefunds: jest.fn(),
    completeRefund: jest.fn(),
    findByIdWithBooking: jest.fn(),
  } as unknown as jest.Mocked<PaymentsRepository>;
}

describe('RefundsService', () => {
  let repo: jest.Mocked<PaymentsRepository>;
  let service: RefundsService;

  beforeEach(() => {
    repo = makeRepo();
    service = new RefundsService(repo);
  });

  it('defaults to the PENDING queue and builds pagination metadata', async () => {
    repo.listRefunds.mockResolvedValue({ data: [{ id: PAYMENT_ID }], total: 3 });

    const result = await service.list({ page: 2, limit: 1 });

    expect(repo.listRefunds).toHaveBeenCalledWith('PENDING', {
      page: 2,
      limit: 1,
      skip: 1,
      take: 1,
    });
    expect(result.meta).toEqual({
      total: 3,
      page: 2,
      limit: 1,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
  });

  it('passes the requested refund status filter through', async () => {
    repo.listRefunds.mockResolvedValue({ data: [], total: 0 });

    await service.list({ page: 1, limit: 20, status: 'ALL' });

    expect(repo.listRefunds).toHaveBeenCalledWith('ALL', {
      page: 1,
      limit: 20,
      skip: 0,
      take: 20,
    });
  });

  it('completes a pending refund with optional reference and note', async () => {
    const item = { id: PAYMENT_ID, refundStatus: RefundStatus.REFUNDED };
    repo.completeRefund.mockResolvedValue(item as never);

    await expect(
      service.complete(
        PAYMENT_ID,
        { reference: 'ESEWA-123', note: 'Done' },
        staffActor,
      ),
    ).resolves.toBe(item);
    expect(repo.completeRefund).toHaveBeenCalledWith(
      PAYMENT_ID,
      STAFF_ID,
      expect.any(Date),
      'ESEWA-123',
      'Done',
    );
  });

  it('returns 404 when the payment does not exist', async () => {
    repo.completeRefund.mockResolvedValue(null);
    repo.findByIdWithBooking.mockResolvedValue(null);

    await expect(
      service.complete(PAYMENT_ID, {}, staffActor),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns 409 when the refund is not pending', async () => {
    repo.completeRefund.mockResolvedValue(null);
    repo.findByIdWithBooking.mockResolvedValue({
      id: PAYMENT_ID,
      status: PaymentStatus.COMPLETED,
      refundStatus: RefundStatus.NOT_ELIGIBLE,
    } as never);

    await expect(
      service.complete(PAYMENT_ID, {}, staffActor),
    ).rejects.toMatchObject({
      status: 409,
      response: { errorCode: 'REFUND_NOT_PENDING' },
    });
  });
});
