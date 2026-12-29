import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
  Role,
} from '../src/generated/prisma/client';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import {
  createTestApp,
  DEFAULT_BRANCH_ID,
  resetDatabase,
} from './helpers/test-app';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

describe('Refunds & cancellation policy (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  async function register(
    email = 'customer@example.com',
    name = 'Test Customer',
  ) {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      email: email.toLowerCase(),
      name,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function registerWithRole(role: Role, email: string, name: string) {
    const user = await register(email, name);
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        role,
        branchId: role === Role.STAFF ? DEFAULT_BRANCH_ID : null,
      },
    });
    const accessToken = await jwtService.signAsync(
      {
        sub: updated.id,
        email: updated.email,
        role: updated.role,
        branchId: updated.branchId,
        type: 'access',
      },
      { expiresIn: 900 },
    );
    return { ...user, auth: `Bearer ${accessToken}` };
  }

  async function seedPaidBooking(opts: {
    customerId: string;
    startsAt: Date;
    amountPaisa?: number;
    provider?: PaymentProvider;
  }) {
    const table = await prisma.table.create({
      data: { name: `T-${Math.random().toString(36).slice(2, 8)}`, capacity: 6 },
    });
    const booking = await prisma.booking.create({
      data: {
        tableId: table.id,
        customerId: opts.customerId,
        startsAt: opts.startsAt,
        endsAt: new Date(opts.startsAt.getTime() + 2 * HOUR),
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: opts.amountPaisa ?? 100_000,
      },
    });
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: opts.provider ?? PaymentProvider.ESEWA,
        status: PaymentStatus.COMPLETED,
        amountPaisa: opts.amountPaisa ?? 100_000,
        providerTransactionId: 'GW-TX-1',
        verifiedAt: new Date(),
      },
    });
    return { table, booking, payment };
  }

  it('marks a paid cancellation outside the cutoff as PENDING full refund and lets staff complete it', async () => {
    const customer = await register();
    const staff = await registerWithRole(Role.STAFF, 'staff@example.com', 'Staff');
    const { booking, payment } = await seedPaidBooking({
      customerId: customer.id,
      startsAt: new Date(Date.now() + 3 * DAY),
      amountPaisa: 150_000,
    });

    const cancelled = await api()
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({ reason: 'Change of plans' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.payments).toEqual([
      expect.objectContaining({
        id: payment.id,
        refundStatus: RefundStatus.PENDING,
        refundAmountPaisa: 150_000,
      }),
    ]);

    // Customer cannot access the staff refund queue.
    await api()
      .get('/api/v1/refunds')
      .set('Authorization', customer.auth)
      .expect(403);

    const queue = await api()
      .get('/api/v1/refunds?status=PENDING')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(queue.body.meta.total).toBe(1);
    expect(queue.body.data[0]).toMatchObject({
      id: payment.id,
      amountPaisa: 150_000,
      refundStatus: 'PENDING',
      refundAmountPaisa: 150_000,
      booking: {
        id: booking.id,
        status: 'CANCELLED',
        customer: { id: customer.id, email: customer.email },
      },
    });

    const completed = await api()
      .post(`/api/v1/refunds/${payment.id}/complete`)
      .set('Authorization', staff.auth)
      .send({ reference: 'ESEWA-REF-42', note: 'Processed in merchant portal' })
      .expect(200);
    expect(completed.body).toMatchObject({
      id: payment.id,
      refundStatus: 'REFUNDED',
      refundAmountPaisa: 150_000,
      refundReference: 'ESEWA-REF-42',
      refundNote: 'Processed in merchant portal',
      refundedBy: { id: staff.id, name: staff.name },
    });
    expect(completed.body.refundedAt).toBeTruthy();

    // Repeat completion is rejected; the refund no longer appears in PENDING.
    const repeat = await api()
      .post(`/api/v1/refunds/${payment.id}/complete`)
      .set('Authorization', staff.auth)
      .send({})
      .expect(409);
    expect(repeat.body.code).toBe('REFUND_NOT_PENDING');

    const pendingAfter = await api()
      .get('/api/v1/refunds')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(pendingAfter.body.meta.total).toBe(0);

    const refunded = await api()
      .get('/api/v1/refunds?status=REFUNDED')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(refunded.body.meta.total).toBe(1);
    expect(refunded.body.data[0].id).toBe(payment.id);
  });

  it('marks a paid cancellation inside the cutoff NOT_ELIGIBLE and exposes it in the ALL queue', async () => {
    const customer = await register();
    const admin = await registerWithRole(Role.ADMIN, 'admin@example.com', 'Admin');
    const { booking, payment } = await seedPaidBooking({
      customerId: customer.id,
      startsAt: new Date(Date.now() + 2 * HOUR),
      amountPaisa: 100_000,
    });

    const cancelled = await api()
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({ reason: 'Last minute' })
      .expect(200);
    expect(cancelled.body.payments[0]).toMatchObject({
      refundStatus: 'NOT_ELIGIBLE',
      refundAmountPaisa: 0,
    });

    const pending = await api()
      .get('/api/v1/refunds')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(pending.body.meta.total).toBe(0);

    const all = await api()
      .get('/api/v1/refunds?status=ALL')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(all.body.meta.total).toBe(1);
    expect(all.body.data[0]).toMatchObject({
      id: payment.id,
      refundStatus: 'NOT_ELIGIBLE',
      refundAmountPaisa: 0,
    });

    const complete = await api()
      .post(`/api/v1/refunds/${payment.id}/complete`)
      .set('Authorization', admin.auth)
      .send({})
      .expect(409);
    expect(complete.body.code).toBe('REFUND_NOT_PENDING');
  });
});
