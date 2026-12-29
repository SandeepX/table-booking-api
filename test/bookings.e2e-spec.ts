import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { nptWallClock, nptWallTimeToUtc } from '../src/common/utils/npt-time';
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

describe('Bookings (e2e)', () => {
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
    password = 'StrongPass123!',
  ) {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password, name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      email: email.toLowerCase(),
      name,
      accessToken: response.body.accessToken as string,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function registerWithRole(
    role: Role,
    email: string,
    name = 'Staff User',
  ) {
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
    return { ...user, auth: `Bearer ${accessToken}`, accessToken };
  }

  async function makeTable(
    name: string,
    capacity = 4,
    area: string | null = 'Window',
    isActive = true,
  ) {
    return prisma.table.create({
      data: { name, capacity, area, isActive },
    });
  }

  async function createBookingRow(opts: {
    tableId: string;
    customerId: string;
    startsAt: Date;
    endsAt: Date;
    status: BookingStatus;
    paymentDueAt?: Date | null;
  }) {
    return prisma.booking.create({
      data: {
        tableId: opts.tableId,
        customerId: opts.customerId,
        startsAt: opts.startsAt,
        endsAt: opts.endsAt,
        partySize: 2,
        status: opts.status,
        depositAmountPaisa: 100_000,
        paymentDueAt: opts.paymentDueAt ?? null,
      },
    });
  }

  it('POST /bookings creates a PENDING_PAYMENT booking with server-computed deposit and hold', async () => {
    const customer = await register();
    const table = await makeTable('T1', 4, 'Window');
    const startsAt = new Date(Date.now() + DAY);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const before = Date.now();
    const response = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 3,
        notes: 'Window please',
      })
      .expect(201);
    const after = Date.now();

    expect(response.body).toMatchObject({
      customerId: customer.id,
      tableId: table.id,
      partySize: 3,
      status: 'PENDING_PAYMENT',
      depositAmountPaisa: 150_000,
      notes: 'Window please',
      cancelledAt: null,
      cancelledById: null,
      cancellationReason: null,
      completedAt: null,
      table: {
        id: table.id,
        name: 'T1',
        capacity: 4,
        area: 'Window',
      },
      customer: {
        id: customer.id,
        name: 'Test Customer',
        email: 'customer@example.com',
      },
    });
    expect(response.body.startsAt).toBe(startsAt.toISOString());
    expect(response.body.endsAt).toBe(endsAt.toISOString());

    const paymentDueAt = new Date(response.body.paymentDueAt).getTime();
    expect(paymentDueAt).toBeGreaterThanOrEqual(before + 15 * MINUTE);
    expect(paymentDueAt).toBeLessThanOrEqual(after + 15 * MINUTE);

    const stored = await prisma.booking.findUnique({
      where: { id: response.body.id },
    });
    expect(stored).toMatchObject({
      status: BookingStatus.PENDING_PAYMENT,
      depositAmountPaisa: 150_000,
      customerId: customer.id,
      tableId: table.id,
    });

    await api()
      .post('/api/v1/bookings')
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(401);
  });

  it('validates booking input and business rules', async () => {
    const customer = await register();
    const table = await makeTable('T1', 4);
    const inactive = await makeTable('T2', 4, null, false);
    const startsAt = new Date(Date.now() + DAY);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);
    const valid = {
      tableId: table.id,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      partySize: 2,
    };

    for (const body of [
      { ...valid, tableId: 'not-a-uuid' },
      { ...valid, partySize: 0 },
      { ...valid, partySize: 51 },
      { ...valid, partySize: 'two' },
      { ...valid, startsAt: 'not-a-date' },
      { ...valid, extra: 'nope' },
    ]) {
      await api()
        .post('/api/v1/bookings')
        .set('Authorization', customer.auth)
        .send(body)
        .expect(400);
    }

    await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        ...valid,
        startsAt: new Date(Date.now() - HOUR).toISOString(),
        endsAt: new Date(Date.now() + HOUR).toISOString(),
      })
      .expect(400);

    const notAfter = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({ ...valid, endsAt: startsAt.toISOString() })
      .expect(400);
    expect(notAfter.body.code).toBe('INVALID_TIME_WINDOW');

    await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        ...valid,
        endsAt: new Date(startsAt.getTime() + 15 * MINUTE).toISOString(),
      })
      .expect(400);

    await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        ...valid,
        endsAt: new Date(startsAt.getTime() + 5 * HOUR).toISOString(),
      })
      .expect(400);

    const tooFar = new Date(Date.now() + 61 * DAY);
    const farResponse = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        ...valid,
        startsAt: tooFar.toISOString(),
        endsAt: new Date(tooFar.getTime() + HOUR).toISOString(),
      })
      .expect(400);
    expect(farResponse.body.code).toBe('BOOKING_TOO_FAR_IN_ADVANCE');

    const tooMany = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({ ...valid, partySize: 5 })
      .expect(400);
    expect(tooMany.body.code).toBe('PARTY_TOO_LARGE');

    const missing = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        ...valid,
        tableId: '00000000-0000-4000-8000-000000000000',
      })
      .expect(404);
    expect(missing.body.code).toBe('TABLE_NOT_FOUND');

    const inactiveResponse = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({ ...valid, tableId: inactive.id })
      .expect(409);
    expect(inactiveResponse.body.code).toBe('TABLE_INACTIVE');
  });

  it('prevents double bookings and allows adjacent slots', async () => {
    const customer = await register('customer@example.com');
    const other = await register('other@example.com');
    const table = await makeTable('T1', 4);

    const dayStart = new Date(Date.now() + DAY);
    dayStart.setUTCHours(6, 15, 0, 0); // 12:00 Nepal time, avoids midnight crossings
    const at = (hoursFromDayStart: number) =>
      new Date(dayStart.getTime() + hoursFromDayStart * HOUR);
    const create = (startHour: number, durationHours = 2) =>
      api()
        .post('/api/v1/bookings')
        .set('Authorization', customer.auth)
        .send({
          tableId: table.id,
          startsAt: at(startHour).toISOString(),
          endsAt: at(startHour + durationHours).toISOString(),
          partySize: 2,
        });

    await create(0).expect(201); // 18:00-20:00 relative

    const overlap = await create(1).expect(409);
    expect(overlap.body.code).toBe('BOOKING_CONFLICT');

    const contained = await create(0, 1).expect(409);
    expect(contained.body.code).toBe('BOOKING_CONFLICT');

    const otherCustomerOverlap = await api()
      .post('/api/v1/bookings')
      .set('Authorization', other.auth)
      .send({
        tableId: table.id,
        startsAt: at(0.5).toISOString(),
        endsAt: at(2.5).toISOString(),
        partySize: 2,
      })
      .expect(409);
    expect(otherCustomerOverlap.body.code).toBe('BOOKING_CONFLICT');

    // Touching edges are allowed: [start, end) half-open intervals.
    await create(-2, 2).expect(201); // ends exactly when the first starts
    await create(2, 2).expect(201); // starts exactly when the first ends

    expect(await prisma.booking.count({ where: { tableId: table.id } })).toBe(3);
  });

  it('handles concurrent requests for the same slot with exactly one winner', async () => {
    const customer = await register();
    const table = await makeTable('T1', 4);
    const startsAt = new Date(Date.now() + DAY);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        api()
          .post('/api/v1/bookings')
          .set('Authorization', customer.auth)
          .send({
            tableId: table.id,
            startsAt: startsAt.toISOString(),
            endsAt: endsAt.toISOString(),
            partySize: 2,
          }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const response of responses.filter((r) => r.status === 409)) {
      expect(response.body.code).toBe('BOOKING_CONFLICT');
    }
    expect(await prisma.booking.count()).toBe(1);
  });

  it('lazily expires overdue unpaid holds and frees the table', async () => {
    const customer = await register();
    const table = await makeTable('T1', 4);
    const startsAt = new Date(Date.now() + DAY);
    startsAt.setUTCHours(6, 15, 0, 0); // 12:00 Nepal time, avoids midnight crossings
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const first = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(201);

    // Simulate the hold expiring.
    await prisma.booking.update({
      where: { id: first.body.id },
      data: { paymentDueAt: new Date(Date.now() - MINUTE) },
    });

    const second = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(201);
    expect(second.body.id).not.toBe(first.body.id);

    const firstStored = await prisma.booking.findUnique({
      where: { id: first.body.id },
    });
    expect(firstStored?.status).toBe(BookingStatus.EXPIRED);

    // GET also sweeps: an expired hold is reported as EXPIRED.
    const third = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: new Date(startsAt.getTime() + 3 * HOUR).toISOString(),
        endsAt: new Date(startsAt.getTime() + 4 * HOUR).toISOString(),
        partySize: 2,
      })
      .expect(201);
    await prisma.booking.update({
      where: { id: third.body.id },
      data: { paymentDueAt: new Date(Date.now() - MINUTE) },
    });

    const list = await api()
      .get('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .expect(200);
    const statuses = Object.fromEntries(
      list.body.data.map((b: { id: string; status: string }) => [b.id, b.status]),
    );
    expect(statuses[first.body.id]).toBe('EXPIRED');
    expect(statuses[second.body.id]).toBe('PENDING_PAYMENT');
    expect(statuses[third.body.id]).toBe('EXPIRED');
  });

  it('GET /bookings scopes customers to their own bookings while staff can filter all', async () => {
    const customerA = await register('alice@example.com', 'Alice Sharma');
    const customerB = await register('bob@example.com', 'Bob Thapa');
    const staff = await registerWithRole(Role.STAFF, 'staff@example.com');

    const table1 = await makeTable('T1', 4);
    const table2 = await makeTable('T2', 4);
    const base = nptWallTimeToUtc(
      nptWallClock(new Date(Date.now() + DAY)).date,
      12 * 60,
    );
    const at = (hours: number) => new Date(base.getTime() + hours * HOUR);

    const bookingA1 = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customerA.auth)
      .send({
        tableId: table1.id,
        startsAt: at(0).toISOString(),
        endsAt: at(2).toISOString(),
        partySize: 2,
      })
      .expect(201);
    const bookingB1 = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customerB.auth)
      .send({
        tableId: table1.id,
        startsAt: at(4).toISOString(),
        endsAt: at(6).toISOString(),
        partySize: 2,
      })
      .expect(201);
    await api()
      .post('/api/v1/bookings')
      .set('Authorization', customerB.auth)
      .send({
        tableId: table2.id,
        startsAt: at(0).toISOString(),
        endsAt: at(2).toISOString(),
        partySize: 2,
      })
      .expect(201);

    const own = await api()
      .get('/api/v1/bookings')
      .set('Authorization', customerA.auth)
      .expect(200);
    expect(own.body.meta.total).toBe(1);
    expect(own.body.data[0].id).toBe(bookingA1.body.id);

    // Customer cannot widen scope with customerId query param.
    const spoofed = await api()
      .get(`/api/v1/bookings?customerId=${customerB.id}`)
      .set('Authorization', customerA.auth)
      .expect(200);
    expect(spoofed.body.meta.total).toBe(1);
    expect(spoofed.body.data[0].id).toBe(bookingA1.body.id);

    const all = await api()
      .get('/api/v1/bookings')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(all.body.meta.total).toBe(3);

    const byCustomer = await api()
      .get(`/api/v1/bookings?customerId=${customerB.id}`)
      .set('Authorization', staff.auth)
      .expect(200);
    expect(byCustomer.body.meta.total).toBe(2);

    const byTable = await api()
      .get(`/api/v1/bookings?tableId=${table2.id}`)
      .set('Authorization', staff.auth)
      .expect(200);
    expect(byTable.body.meta.total).toBe(1);
    expect(byTable.body.data[0].tableId).toBe(table2.id);

    const byStatus = await api()
      .get('/api/v1/bookings?status=PENDING_PAYMENT')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(byStatus.body.meta.total).toBe(3);

    const byWindow = await api()
      .get(
        `/api/v1/bookings?from=${at(3).toISOString()}&to=${at(5).toISOString()}`,
      )
      .set('Authorization', staff.auth)
      .expect(200);
    expect(byWindow.body.meta.total).toBe(1);
    expect(byWindow.body.data[0].id).toBe(bookingB1.body.id);

    const pageTwo = await api()
      .get('/api/v1/bookings?page=2&limit=2')
      .set('Authorization', staff.auth)
      .expect(200);
    expect(pageTwo.body.meta).toEqual({
      total: 3,
      page: 2,
      limit: 2,
      totalPages: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(pageTwo.body.data).toHaveLength(1);

    await api()
      .get('/api/v1/bookings?status=WHATEVER')
      .set('Authorization', staff.auth)
      .expect(400);
    await api()
      .get('/api/v1/bookings?tableId=not-a-uuid')
      .set('Authorization', staff.auth)
      .expect(400);
    const badRange = await api()
      .get(
        `/api/v1/bookings?from=${at(5).toISOString()}&to=${at(1).toISOString()}`,
      )
      .set('Authorization', staff.auth)
      .expect(400);
    expect(badRange.body.code).toBe('INVALID_DATE_RANGE');

    // Single booking access.
    await api()
      .get(`/api/v1/bookings/${bookingA1.body.id}`)
      .set('Authorization', customerA.auth)
      .expect(200);
    await api()
      .get(`/api/v1/bookings/${bookingA1.body.id}`)
      .set('Authorization', customerB.auth)
      .expect(404);
    await api()
      .get(`/api/v1/bookings/${bookingA1.body.id}`)
      .set('Authorization', staff.auth)
      .expect(200);
    await api()
      .get('/api/v1/bookings/00000000-0000-4000-8000-000000000000')
      .set('Authorization', staff.auth)
      .expect(404);
    await api()
      .get('/api/v1/bookings/not-a-uuid')
      .set('Authorization', staff.auth)
      .expect(400);
    await api().get('/api/v1/bookings').expect(401);
  });

  it('POST /bookings/:id/cancel cancels active bookings, frees the slot and cancels initiated payments', async () => {
    const customer = await register('customer@example.com');
    const other = await register('other@example.com');
    const staff = await registerWithRole(Role.STAFF, 'staff@example.com');
    const table = await makeTable('T1', 4);
    const startsAt = new Date(Date.now() + DAY);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const created = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 3,
      })
      .expect(201);

    const payment = await prisma.payment.create({
      data: {
        bookingId: created.body.id,
        provider: PaymentProvider.ESEWA,
        amountPaisa: created.body.depositAmountPaisa,
      },
    });

    await api()
      .post(`/api/v1/bookings/${created.body.id}/cancel`)
      .set('Authorization', other.auth)
      .send({})
      .expect(404);

    const cancelled = await api()
      .post(`/api/v1/bookings/${created.body.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({ reason: 'Change of plans' })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Change of plans',
      cancelledById: customer.id,
    });
    expect(cancelled.body.cancelledAt).toBeTruthy();

    const paymentAfter = await prisma.payment.findUnique({
      where: { id: payment.id },
    });
    expect(paymentAfter?.status).toBe(PaymentStatus.CANCELLED);
    expect(paymentAfter?.failureReason).toBe('Booking cancelled');

    // Idempotent: cancelling again (with no body) returns the same booking.
    const again = await api()
      .post(`/api/v1/bookings/${created.body.id}/cancel`)
      .set('Authorization', customer.auth)
      .expect(200);
    expect(again.body.status).toBe('CANCELLED');
    expect(again.body.cancellationReason).toBe('Change of plans');

    // The slot is free again.
    await api()
      .post('/api/v1/bookings')
      .set('Authorization', other.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(201);

    // Completed / no-show / expired bookings cannot be cancelled.
    const table2 = await makeTable('T2', 4);
    for (const status of [
      BookingStatus.COMPLETED,
      BookingStatus.NO_SHOW,
      BookingStatus.EXPIRED,
    ]) {
      const row = await createBookingRow({
        tableId: table2.id,
        customerId: customer.id,
        startsAt: new Date(Date.now() + 2 * DAY),
        endsAt: new Date(Date.now() + 2 * DAY + 2 * HOUR),
        status,
      });
      const res = await api()
        .post(`/api/v1/bookings/${row.id}/cancel`)
        .set('Authorization', customer.auth)
        .send({})
        .expect(409);
      expect(res.body.code).toBe('BOOKING_NOT_CANCELLABLE');
    }

    // Once started, customers cannot cancel online; staff still can.
    const table3 = await makeTable('T3', 4);
    const started = await createBookingRow({
      tableId: table3.id,
      customerId: customer.id,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
      status: BookingStatus.CONFIRMED,
    });
    const customerStarted = await api()
      .post(`/api/v1/bookings/${started.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({})
      .expect(409);
    expect(customerStarted.body.code).toBe('BOOKING_ALREADY_STARTED');

    const staffCancel = await api()
      .post(`/api/v1/bookings/${started.id}/cancel`)
      .set('Authorization', staff.auth)
      .send({ reason: 'Guest left' })
      .expect(200);
    expect(staffCancel.body.status).toBe('CANCELLED');
    expect(staffCancel.body.cancelledById).toBe(staff.id);

    await api()
      .post('/api/v1/bookings/00000000-0000-4000-8000-000000000000/cancel')
      .set('Authorization', customer.auth)
      .send({})
      .expect(404);
    await api()
      .post('/api/v1/bookings/not-a-uuid/cancel')
      .set('Authorization', customer.auth)
      .send({})
      .expect(400);
    await api()
      .post(`/api/v1/bookings/${created.body.id}/cancel`)
      .send({})
      .expect(401);
  });

  it('PATCH /bookings/:id/status lets staff complete or mark no-show only from CONFIRMED', async () => {
    const customer = await register();
    const staff = await registerWithRole(Role.STAFF, 'staff@example.com');
    const table = await makeTable('T1', 4);
    const startsAt = new Date(Date.now() + DAY);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const pending = await api()
      .post('/api/v1/bookings')
      .set('Authorization', customer.auth)
      .send({
        tableId: table.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(201);

    const tooEarly = await api()
      .patch(`/api/v1/bookings/${pending.body.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'COMPLETED' })
      .expect(409);
    expect(tooEarly.body.code).toBe('INVALID_STATUS_TRANSITION');

    const futureConfirmed = await prisma.booking.update({
      where: { id: pending.body.id },
      data: { status: BookingStatus.CONFIRMED },
    });

    const notStarted = await api()
      .patch(`/api/v1/bookings/${futureConfirmed.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'COMPLETED' })
      .expect(409);
    expect(notStarted.body.code).toBe('BOOKING_NOT_STARTED');

    const startedAt = new Date(Date.now() - HOUR);
    const completedRow = await prisma.booking.update({
      where: { id: futureConfirmed.id },
      data: {
        status: BookingStatus.CONFIRMED,
        startsAt: startedAt,
        endsAt: new Date(startedAt.getTime() + 2 * HOUR),
      },
    });

    const forbidden = await api()
      .patch(`/api/v1/bookings/${completedRow.id}/status`)
      .set('Authorization', customer.auth)
      .send({ status: 'COMPLETED' })
      .expect(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');

    const invalidStatus = await api()
      .patch(`/api/v1/bookings/${completedRow.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'CONFIRMED' })
      .expect(400);
    expect(invalidStatus.body.statusCode).toBe(400);

    const completed = await api()
      .patch(`/api/v1/bookings/${completedRow.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(completed.body.status).toBe('COMPLETED');
    expect(completed.body.completedAt).toBeTruthy();

    // Idempotent repeat.
    await api()
      .patch(`/api/v1/bookings/${completedRow.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'COMPLETED' })
      .expect(200);

    const noShowRow = await createBookingRow({
      tableId: table.id,
      customerId: customer.id,
      startsAt: new Date(Date.now() - 2 * HOUR),
      endsAt: new Date(Date.now() - HOUR),
      status: BookingStatus.CONFIRMED,
    });
    const noShow = await api()
      .patch(`/api/v1/bookings/${noShowRow.id}/status`)
      .set('Authorization', staff.auth)
      .send({ status: 'NO_SHOW' })
      .expect(200);
    expect(noShow.body.status).toBe('NO_SHOW');
    expect(noShow.body.completedAt).toBeNull();

    await api()
      .patch('/api/v1/bookings/00000000-0000-4000-8000-000000000000/status')
      .set('Authorization', staff.auth)
      .send({ status: 'NO_SHOW' })
      .expect(404);
    await api()
      .patch(`/api/v1/bookings/${completedRow.id}/status`)
      .send({ status: 'NO_SHOW' })
      .expect(401);
  });
});
