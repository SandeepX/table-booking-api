import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  Role,
} from '../src/generated/prisma/client';
import {
  createTestApp,
  DEFAULT_BRANCH_ID,
  resetDatabase,
} from './helpers/test-app';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NPT_OFFSET_MS = 345 * MINUTE;

/** A date in the future at 12:00 Nepal time, two hours long. */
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

describe('Branch isolation (e2e)', () => {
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

  async function staffFor(branchId: string | null, email: string) {
    const user = await register(email, 'Branch Staff');
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: Role.STAFF, branchId },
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

  async function createBranch(name: string, phone = '9800000000') {
    const branch = await prisma.branch.create({
      data: { name, address: 'Pokhara', phone, isActive: true },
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

  async function createBookingRow(
    tableId: string,
    customerId: string,
    status: BookingStatus = BookingStatus.CONFIRMED,
  ) {
    const { startsAt, endsAt } = futureSlot();
    return prisma.booking.create({
      data: {
        tableId,
        customerId,
        startsAt,
        endsAt,
        partySize: 2,
        status,
        depositAmountPaisa: 100_000,
      },
    });
  }

  it('keeps staff inside their branch for booking reads and writes', async () => {
    const branchB = await createBranch('Lakeside');
    const customer = await register('customer@example.com');
    const staffA = await staffFor(DEFAULT_BRANCH_ID, 'staff-a@example.com');
    const admin = await staffFor(null, 'admin@example.com');
    // Promote admin user.
    const adminUser = await prisma.user.update({
      where: { email: 'admin@example.com' },
      data: { role: Role.ADMIN, branchId: null },
    });
    const adminToken = await jwtService.signAsync(
      {
        sub: adminUser.id,
        email: adminUser.email,
        role: Role.ADMIN,
        branchId: null,
        type: 'access',
      },
      { expiresIn: 900 },
    );
    const adminAuth = `Bearer ${adminToken}`;
    void admin;

    const tableA = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'A1', capacity: 4 },
    });
    const tableB = await prisma.table.create({
      data: { branchId: branchB.id, name: 'B1', capacity: 4 },
    });
    const bookingA = await createBookingRow(tableA.id, customer.id);
    const bookingB = await createBookingRow(tableB.id, customer.id);
    const { startsAt, endsAt } = futureSlot(5);

    // List is pinned to the staff member's branch.
    const listOwn = await api()
      .get('/api/v1/bookings')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(listOwn.body.meta.total).toBe(1);
    expect(listOwn.body.data[0].id).toBe(bookingA.id);

    const listOther = await api()
      .get('/api/v1/bookings')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(listOther.body.data.some((b: { id: string }) => b.id === bookingB.id)).toBe(false);

    const listForbidden = await api()
      .get(`/api/v1/bookings?branchId=${branchB.id}`)
      .set('Authorization', staffA.auth)
      .expect(403);
    expect(listForbidden.body.code).toBe('BRANCH_FORBIDDEN');

    // Reading a booking from another branch looks like a missing booking.
    await api()
      .get(`/api/v1/bookings/${bookingB.id}`)
      .set('Authorization', staffA.auth)
      .expect(404);

    // Changing another branch's booking is blocked.
    await api()
      .post(`/api/v1/bookings/${bookingB.id}/cancel`)
      .set('Authorization', staffA.auth)
      .send({})
      .expect(404);
    await api()
      .patch(`/api/v1/bookings/${bookingB.id}/status`)
      .set('Authorization', staffA.auth)
      .send({ status: 'COMPLETED' })
      .expect(404);
    await api()
      .patch(`/api/v1/bookings/${bookingB.id}/arrival`)
      .set('Authorization', staffA.auth)
      .send({ state: 'CHECK_IN' })
      .expect(404);
    await api()
      .patch(`/api/v1/bookings/${bookingB.id}/reschedule`)
      .set('Authorization', staffA.auth)
      .send({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })
      .expect(404);

    // Staff cannot create a manual booking in another branch.
    const manualOther = await api()
      .post('/api/v1/bookings/manual')
      .set('Authorization', staffA.auth)
      .send({
        source: 'PHONE',
        branchId: branchB.id,
        tableId: tableB.id,
        guestName: 'Other Branch Guest',
        guestPhone: '9800000099',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(403);
    expect(manualOther.body.code).toBe('BRANCH_FORBIDDEN');

    // Day view for another branch is forbidden; own branch shows only A.
    await api()
      .get(`/api/v1/bookings/day?date=2026-12-31&branchId=${branchB.id}`)
      .set('Authorization', staffA.auth)
      .expect(403);
    const day = await api()
      .get('/api/v1/bookings/day?date=2026-12-31')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(day.body.branchId).toBe(DEFAULT_BRANCH_ID);
    expect(day.body.tables.every((t: { name: string }) => t.name.startsWith('A'))).toBe(true);

    // Admins see all branches.
    const adminList = await api()
      .get('/api/v1/bookings')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(adminList.body.meta.total).toBe(2);
    await api()
      .get(`/api/v1/bookings/${bookingB.id}`)
      .set('Authorization', adminAuth)
      .expect(200);
  });

  it('does not let staff read or change another branch menu or pre-orders', async () => {
    const branchB = await createBranch('Lakeside');
    const customer = await register('customer@example.com');
    const staffA = await staffFor(DEFAULT_BRANCH_ID, 'staff-a@example.com');

    const itemA = await prisma.menuItem.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'Momo A', pricePaisa: 30000 },
    });
    const itemAInactive = await prisma.menuItem.create({
      data: {
        branchId: DEFAULT_BRANCH_ID,
        name: 'Old A',
        pricePaisa: 10000,
        isActive: false,
      },
    });
    const itemB = await prisma.menuItem.create({
      data: { branchId: branchB.id, name: 'Momo B', pricePaisa: 40000 },
    });

    const tableB = await prisma.table.create({
      data: { branchId: branchB.id, name: 'B1', capacity: 4 },
    });
    const bookingB = await createBookingRow(tableB.id, customer.id);

    // Public menu is still browsable per branch, active items only.
    const publicB = await api()
      .get(`/api/v1/menu?branchId=${branchB.id}`)
      .expect(200);
    expect(publicB.body.map((m: { id: string }) => m.id)).toEqual([itemB.id]);
    const publicInactive = await api()
      .get(`/api/v1/menu?includeInactive=true`)
      .expect(200);
    expect(publicInactive.body.map((m: { id: string }) => m.id)).toEqual([itemA.id]);

    // Staff only read their own branch; inactive items are visible there.
    const staffOwn = await api()
      .get('/api/v1/menu?includeInactive=true')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(staffOwn.body.map((m: { id: string }) => m.id).sort()).toEqual(
      [itemA.id, itemAInactive.id].sort(),
    );

    const staffOther = await api()
      .get(`/api/v1/menu?branchId=${branchB.id}`)
      .set('Authorization', staffA.auth)
      .expect(403);
    expect(staffOther.body.code).toBe('BRANCH_FORBIDDEN');

    // Menu writes are admin-only, so staff cannot change branch B's menu.
    await api()
      .patch(`/api/v1/menu/${itemB.id}`)
      .set('Authorization', staffA.auth)
      .send({ pricePaisa: 1 })
      .expect(403);
    const itemBAfter = await prisma.menuItem.findUnique({
      where: { id: itemB.id },
    });
    expect(itemBAfter?.pricePaisa).toBe(itemB.pricePaisa);

    // Pre-ordering on another branch's booking is blocked.
    const preOrder = await api()
      .put(`/api/v1/bookings/${bookingB.id}/items`)
      .set('Authorization', staffA.auth)
      .send({ items: [{ menuItemId: itemB.id, quantity: 1 }] })
      .expect(404);
    expect(preOrder.body.code).toBe('BOOKING_NOT_FOUND');

    // Pre-ordering own branch works.
    const tableA = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'A1', capacity: 4 },
    });
    const bookingA = await createBookingRow(tableA.id, customer.id);
    const ownOrder = await api()
      .put(`/api/v1/bookings/${bookingA.id}/items`)
      .set('Authorization', staffA.auth)
      .send({ items: [{ menuItemId: itemA.id, quantity: 2 }] })
      .expect(200);
    expect(ownOrder.body.items).toHaveLength(1);
  });

  it('keeps staff revenue analytics tied to their own branch', async () => {
    const branchB = await createBranch('Lakeside');
    const customer = await register('customer@example.com');
    const staffA = await staffFor(DEFAULT_BRANCH_ID, 'staff-a@example.com');

    const tableA = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'A1', capacity: 4 },
    });
    const tableB = await prisma.table.create({
      data: { branchId: branchB.id, name: 'B1', capacity: 4 },
    });
    const pastSlot = futureSlot(-1);
    const bookingA = await prisma.booking.create({
      data: {
        tableId: tableA.id,
        customerId: customer.id,
        startsAt: pastSlot.startsAt,
        endsAt: pastSlot.endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 100_000,
      },
    });
    const bookingB = await prisma.booking.create({
      data: {
        tableId: tableB.id,
        customerId: customer.id,
        startsAt: pastSlot.startsAt,
        endsAt: pastSlot.endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 100_000,
      },
    });

    await prisma.payment.createMany({
      data: [
        {
          bookingId: bookingA.id,
          provider: PaymentProvider.ESEWA,
          status: PaymentStatus.COMPLETED,
          amountPaisa: 100_000,
          verifiedAt: new Date(),
        },
        {
          bookingId: bookingB.id,
          provider: PaymentProvider.ESEWA,
          status: PaymentStatus.COMPLETED,
          amountPaisa: 450_000,
          verifiedAt: new Date(),
        },
      ],
    });

    const own = await api()
      .get('/api/v1/analytics/summary')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(own.body.branchId).toBe(DEFAULT_BRANCH_ID);
    expect(own.body.totalBookings).toBe(1);
    expect(own.body.paidPaisa).toBe(100_000);
    expect(own.body.netRevenuePaisa).toBe(100_000);

    const forbidden = await api()
      .get(`/api/v1/analytics/summary?branchId=${branchB.id}`)
      .set('Authorization', staffA.auth)
      .expect(403);
    expect(forbidden.body.code).toBe('BRANCH_FORBIDDEN');

    // Staff without a branch cannot read analytics at all.
    const unassigned = await staffFor(null, 'unassigned@example.com');
    const noBranch = await api()
      .get('/api/v1/analytics/summary')
      .set('Authorization', unassigned.auth)
      .expect(403);
    expect(noBranch.body.code).toBe('STAFF_NO_BRANCH');
  });

  it('keeps staff tables and waitlist tied to their own branch', async () => {
    const branchB = await createBranch('Lakeside');
    const customer = await register('customer@example.com');
    const staffA = await staffFor(DEFAULT_BRANCH_ID, 'staff-a@example.com');

    const tableA = await prisma.table.create({
      data: { branchId: DEFAULT_BRANCH_ID, name: 'A1', capacity: 4 },
    });
    const tableB = await prisma.table.create({
      data: { branchId: branchB.id, name: 'B1', capacity: 4 },
    });
    const { startsAt, endsAt } = futureSlot();
    const entryB = await prisma.waitlistEntry.create({
      data: {
        branchId: branchB.id,
        customerId: customer.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });

    const tables = await api()
      .get('/api/v1/tables')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(tables.body.meta.total).toBe(1);
    expect(tables.body.data[0].id).toBe(tableA.id);

    await api()
      .get(`/api/v1/tables/${tableB.id}`)
      .set('Authorization', staffA.auth)
      .expect(404);
    await api()
      .get('/api/v1/tables?branchId=' + branchB.id)
      .set('Authorization', staffA.auth)
      .expect(403);

    const waitlist = await api()
      .get('/api/v1/waitlist')
      .set('Authorization', staffA.auth)
      .expect(200);
    expect(waitlist.body).toHaveLength(0);

    await api()
      .get('/api/v1/waitlist?branchId=' + branchB.id)
      .set('Authorization', staffA.auth)
      .expect(403);
    await api()
      .patch(`/api/v1/waitlist/${entryB.id}/status`)
      .set('Authorization', staffA.auth)
      .send({ status: 'SEATED' })
      .expect(404);
  });
});
