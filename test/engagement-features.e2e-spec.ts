import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
  Role,
} from '../src/generated/prisma/client';
import { NoShowService } from '../src/modules/bookings/no-show.service';
import { MailService } from '../src/modules/notifications/mail.service';
import { SmsService } from '../src/modules/notifications/sms.service';
import {
  createTestApp,
  DEFAULT_BRANCH_ID,
  resetDatabase,
} from './helpers/test-app';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NPT_OFFSET_MS = 345 * MINUTE;

function futureSlot(daysAhead = 3): { startsAt: Date; endsAt: Date } {
  const nptNow = new Date(Date.now() + NPT_OFFSET_MS);
  const utcMidnight = Date.UTC(
    nptNow.getUTCFullYear(),
    nptNow.getUTCMonth(),
    nptNow.getUTCDate() + daysAhead,
  );
  const startsAt = new Date(utcMidnight - NPT_OFFSET_MS + 12 * HOUR);
  return { startsAt, endsAt: new Date(startsAt.getTime() + 2 * HOUR) };
}

function nptDate(date: Date): string {
  return new Date(date.getTime() + NPT_OFFSET_MS).toISOString().slice(0, 10);
}

async function waitFor<T>(
  check: () => T | undefined | Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('Audit, promos/events, QR check-in, SMS, language and no-shows (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let noShowService: NoShowService;
  let mailService: MailService;
  let smsService: SmsService;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);
    noShowService = app.get(NoShowService);
    mailService = app.get(MailService);
    smsService = app.get(SmsService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    mailService.sentMessages.length = 0;
    smsService.sentMessages.length = 0;
  });

  async function register(email: string, name = 'Test User') {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      email: email.toLowerCase(),
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function staffFor(
    branchId: string | null,
    email: string,
    role: Role = Role.STAFF,
  ) {
    const user = await register(email, role === Role.ADMIN ? 'Admin' : 'Staff');
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role, branchId },
    });
    const token = await jwtService.signAsync(
      {
        sub: updated.id,
        email: updated.email,
        role: updated.role,
        branchId: updated.branchId,
        type: 'access',
      },
      { expiresIn: 900 },
    );
    return { ...user, auth: `Bearer ${token}` };
  }

  async function createBranch(name: string) {
    const branch = await prisma.branch.create({
      data: { name, address: 'Pokhara', phone: '9800000000', isActive: true },
    });
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
      await prisma.openingHour.create({
        data: {
          branchId: branch.id,
          dayOfWeek,
          openMinute: 0,
          closeMinute: 1440,
          isClosed: false,
        },
      });
    }
    return branch;
  }

  it('applies festival events, set menus and promo codes to the deposit', async () => {
    const admin = await staffFor(null, 'admin@example.com', Role.ADMIN);
    const customer = await register('customer@example.com', 'Asha');
    const table = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'T1', capacity: 6 },
    });
    const menuItem = await prisma.menuItem.create({
      data: {
        branchId: DEFAULT_BRANCH_ID,
        name: 'Dashain Thali',
        pricePaisa: 59900,
        category: 'Festival',
      },
    });
    const { startsAt, endsAt } = futureSlot();
    const date = nptDate(startsAt);

    const promo = await api()
      .post('/api/v1/promo-codes')
      .set('Authorization', admin.auth)
      .send({
        code: 'dashain10',
        description: 'Dashain discount',
        discountPercent: 10,
        maxUses: 1,
      })
      .expect(201);
    expect(promo.body.code).toBe('DASHAIN10');

    const event = await api()
      .post('/api/v1/events')
      .set('Authorization', admin.auth)
      .send({
        branchId: DEFAULT_BRANCH_ID,
        name: 'Dashain Festival Menu',
        description: 'Festival set menu',
        startDate: date,
        endDate: date,
        depositPerSeatPaisa: 100_000,
        menuItemIds: [menuItem.id],
      })
      .expect(201);
    expect(event.body.menuItems).toHaveLength(1);
    expect(event.body.menuItems[0].menuItem.name).toBe('Dashain Thali');

    const publicEvents = await api()
      .get(`/api/v1/events?branchId=${DEFAULT_BRANCH_ID}&date=${date}`)
      .expect(200);
    expect(publicEvents.body).toHaveLength(1);
    expect(publicEvents.body[0].name).toBe('Dashain Festival Menu');

    // Non-admins cannot manage promos or events.
    await api()
      .post('/api/v1/promo-codes')
      .set('Authorization', customer.auth)
      .send({ code: 'HACK', discountPercent: 50 })
      .expect(403);

    // 2 seats x NPR 1000 = NPR 2000, minus 10% = NPR 1800.
    const booking = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
        promoCode: 'dashain10',
        language: 'ne',
      })
      .expect(201);
    expect(booking.body.depositAmountPaisa).toBe(180_000);
    expect(booking.body.discountAmountPaisa).toBe(20_000);
    expect(booking.body.promoCode.code).toBe('DASHAIN10');
    expect(booking.body.specialEvent.name).toBe('Dashain Festival Menu');
    expect(booking.body.language).toBe('ne');
    expect(booking.body.checkInCode).toMatch(/^AG-[0-9A-F]{12}$/);

    const promoAfter = await prisma.promoCode.findUnique({
      where: { id: promo.body.id },
    });
    expect(promoAfter?.usedCount).toBe(1);

    // The single-use promo cannot be used again.
    const secondSlot = futureSlot(4);
    const exhausted = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: secondSlot.startsAt.toISOString(),
        endsAt: secondSlot.endsAt.toISOString(),
        partySize: 2,
        promoCode: 'DASHAIN10',
      })
      .expect(409);
    expect(exhausted.body.code).toBe('PROMO_EXHAUSTED');

    const invalid = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: secondSlot.startsAt.toISOString(),
        endsAt: secondSlot.endsAt.toISOString(),
        partySize: 2,
        promoCode: 'NOSUCHCODE',
      })
      .expect(400);
    expect(invalid.body.code).toBe('PROMO_INVALID');
  });

  it('emails a QR check-in code, sends Nepali SMS, and checks in staff by scanned code', async () => {
    const staff = await staffFor(DEFAULT_BRANCH_ID, 'staff@example.com');
    const branchB = await createBranch('Lakeside');
    const staffB = await staffFor(branchB.id, 'staff-b@example.com');
    const table = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'T2', capacity: 4 },
    });
    const { startsAt, endsAt } = futureSlot();

    const created = await api()
      .post('/api/v1/bookings/manual')
      .set('Authorization', staff.auth)
      .send({
        source: 'PHONE',
        tableId: table.id,
        guestName: 'Ram Shrestha',
        guestPhone: '+9779800001234',
        guestEmail: 'ram@example.com',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
        language: 'ne',
      })
      .expect(201);
    const code = created.body.checkInCode as string;
    expect(code).toMatch(/^AG-/);

    const mail = await waitFor(() =>
      mailService.sentMessages.find((m) => m.to === 'ram@example.com'),
    );
    expect(mail.subject).toContain('तपाईंको टेबल बुकिङ पक्का भयो');
    expect(mail.text).toContain(code);
    expect(mail.html).toContain('cid:checkin-qr@aangan');

    const sms = await waitFor(() =>
      smsService.sentMessages.find((m) => m.to === '+9779800001234'),
    );
    expect(sms.message).toContain('Mr. Incognito');
    expect(sms.message).toContain(code);

    // Staff from another branch cannot check in this booking.
    await api()
      .post('/api/v1/bookings/check-in')
      .set('Authorization', staffB.auth)
      .send({ code: `AANGAN:${code}` })
      .expect(404);

    const checkedIn = await api()
      .post('/api/v1/bookings/check-in')
      .set('Authorization', staff.auth)
      .send({ code: `AANGAN:${code}` })
      .expect(200);
    expect(checkedIn.body.id).toBe(created.body.id);
    expect(checkedIn.body.checkedInAt).toBeTruthy();

    // Idempotent repeat scan returns the same check-in time.
    const again = await api()
      .post('/api/v1/bookings/check-in')
      .set('Authorization', staff.auth)
      .send({ code })
      .expect(200);
    expect(again.body.checkedInAt).toBe(checkedIn.body.checkedInAt);

    const unknown = await api()
      .post('/api/v1/bookings/check-in')
      .set('Authorization', staff.auth)
      .send({ code: 'AANGAN:AG-000000000000' })
      .expect(404);
    expect(unknown.body.code).toBe('CHECKIN_CODE_NOT_FOUND');
  });

  it('records who cancelled, rescheduled and refunded, and scopes audit logs by branch', async () => {
    const staff = await staffFor(DEFAULT_BRANCH_ID, 'staff@example.com');
    const admin = await staffFor(null, 'admin@example.com', Role.ADMIN);
    const customer = await register('customer@example.com', 'Asha');
    const branchB = await createBranch('Lakeside');
    const tableA = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'A1', capacity: 4 },
    });
    const tableB = await prisma.table.create({
      data: { branchId: branchB.id, name: 'B1', capacity: 4 },
    });
    const slot = futureSlot(5);
    const booking = await prisma.booking.create({
      data: {
        customerId: customer.id,
        tableId: tableA.id,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 100_000,
        checkInCode: 'AG-AAAAAAAAAAAA',
      },
    });
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: PaymentProvider.ESEWA,
        status: PaymentStatus.COMPLETED,
        amountPaisa: 100_000,
        verifiedAt: new Date(),
      },
    });

    // Reschedule and cancel by staff.
    const newSlot = futureSlot(6);
    await api()
      .patch(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', staff.auth)
      .send({
        startsAt: newSlot.startsAt.toISOString(),
        endsAt: newSlot.endsAt.toISOString(),
      })
      .expect(200);
    await api()
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', staff.auth)
      .send({ reason: 'Guest requested' })
      .expect(200);

    const pendingPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(pendingPayment.refundStatus).toBe(RefundStatus.PENDING);

    await api()
      .post(`/api/v1/refunds/${payment.id}/complete`)
      .set('Authorization', staff.auth)
      .send({ reference: 'REF-123', note: 'Processed at counter' })
      .expect(200);

    // Another branch's cancellation must not appear in staff A's audit log.
    const otherBooking = await prisma.booking.create({
      data: {
        customerId: customer.id,
        tableId: tableB.id,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
        checkInCode: 'AG-BBBBBBBBBBBB',
      },
    });
    await api()
      .post(`/api/v1/bookings/${otherBooking.id}/cancel`)
      .set('Authorization', admin.auth)
      .send({})
      .expect(200);

    const ownAudit = await api()
      .get('/api/v1/audit-logs')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(ownAudit.body.meta.total).toBe(3);
    expect(ownAudit.body.data.map((row: { action: string }) => row.action).sort()).toEqual(
      ['BOOKING_CANCELLED', 'BOOKING_RESCHEDULED', 'REFUND_COMPLETED'],
    );
    for (const row of ownAudit.body.data) {
      expect(row.actor.id).toBe(staff.id);
      expect(row.branchId).toBe(DEFAULT_BRANCH_ID);
      expect(row.bookingId).toBe(booking.id);
    }
    const refundAudit = ownAudit.body.data.find(
      (row: { action: string }) => row.action === 'REFUND_COMPLETED',
    );
    expect(refundAudit.entityType).toBe('PAYMENT');
    expect(refundAudit.entityId).toBe(payment.id);
    expect(refundAudit.metadata.reference).toBe('REF-123');

    const cancelAudit = ownAudit.body.data.find(
      (row: { action: string }) => row.action === 'BOOKING_CANCELLED',
    );
    expect(cancelAudit.actor.name).toBe('Staff');
    expect(cancelAudit.metadata.reason).toBe('Guest requested');

    await api()
      .get(`/api/v1/audit-logs?branchId=${branchB.id}`)
      .set('Authorization', staff.auth)
      .expect(403);

    const adminAudit = await api()
      .get('/api/v1/audit-logs')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(adminAudit.body.meta.total).toBe(4);

    await api()
      .get('/api/v1/audit-logs')
      .set('Authorization', customer.auth)
      .expect(403);
  });

  it('auto-forfeits deposits after a no-show and flags repeat no-shows', async () => {
    const customer = await register('customer@example.com', 'Asha');
    const table1 = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'N1', capacity: 4 },
    });
    const table2 = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'N2', capacity: 4 },
    });
    const table3 = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'N3', capacity: 4 },
    });
    const pastStart = new Date(Date.now() - 2 * HOUR);
    const pastEnd = new Date(pastStart.getTime() + HOUR);

    async function confirmedBooking(tableId: string, checkInCode: string) {
      return prisma.booking.create({
        data: {
          customerId: customer.id,
          tableId,
          startsAt: pastStart,
          endsAt: pastEnd,
          partySize: 2,
          status: BookingStatus.CONFIRMED,
          depositAmountPaisa: 100_000,
          checkInCode,
        },
      });
    }
    const b1 = await confirmedBooking(table1.id, 'AG-NOSHOW000001');
    const b2 = await confirmedBooking(table2.id, 'AG-NOSHOW000002');
    const checkedIn = await confirmedBooking(table3.id, 'AG-CHECKEDIN001');
    await prisma.booking.update({
      where: { id: checkedIn.id },
      data: { checkedInAt: new Date() },
    });
    const payments = await Promise.all(
      [b1, b2].map((booking) =>
        prisma.payment.create({
          data: {
            bookingId: booking.id,
            provider: PaymentProvider.ESEWA,
            status: PaymentStatus.COMPLETED,
            amountPaisa: 100_000,
            verifiedAt: new Date(),
          },
        }),
      ),
    );

    const marked = await noShowService.sweepNoShows(new Date());
    expect(marked).toBe(2);

    for (const bookingId of [b1.id, b2.id]) {
      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
      });
      expect(row.status).toBe(BookingStatus.NO_SHOW);
      expect(row.noShowAt).toBeTruthy();
      expect(row.depositForfeitedAt).toBeTruthy();
    }
    const stillConfirmed = await prisma.booking.findUniqueOrThrow({
      where: { id: checkedIn.id },
    });
    expect(stillConfirmed.status).toBe(BookingStatus.CONFIRMED);

    for (const payment of payments) {
      const row = await prisma.payment.findUniqueOrThrow({
        where: { id: payment.id },
      });
      expect(row.status).toBe(PaymentStatus.COMPLETED);
      expect(row.refundStatus).toBe(RefundStatus.NOT_ELIGIBLE);
      expect(row.refundAmountPaisa).toBe(0);
      expect(row.forfeitedAt).toBeTruthy();
    }

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: customer.id },
    });
    expect(user.noShowCount).toBe(2);

    const me = await api()
      .get('/api/v1/users/me')
      .set('Authorization', customer.auth)
      .expect(200);
    expect(me.body.noShowCount).toBe(2);
    expect(me.body.repeatNoShow).toBe(true);

    const audit = await prisma.auditLog.findMany({
      where: { action: 'BOOKING_NO_SHOW' },
    });
    expect(audit).toHaveLength(2);
    expect(audit.every((row) => row.actorId === null)).toBe(true);
  });

  it('saves the customer language preference and updates profile', async () => {
    const customer = await register('nepali@example.com', 'Asha');
    const updated = await api()
      .patch('/api/v1/users/me')
      .set('Authorization', customer.auth)
      .send({ preferredLanguage: 'ne' })
      .expect(200);
    expect(updated.body.preferredLanguage).toBe('ne');
    const me = await api()
      .get('/api/v1/users/me')
      .set('Authorization', customer.auth)
      .expect(200);
    expect(me.body.preferredLanguage).toBe('ne');
  });
});
