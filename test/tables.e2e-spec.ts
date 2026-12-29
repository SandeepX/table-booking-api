import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { BookingStatus, Role } from '../src/generated/prisma/client';
import { createTestApp, resetDatabase } from './helpers/test-app';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * HOUR;

describe('Tables (e2e)', () => {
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
    password = 'StrongPass123!',
    name = 'Test Customer',
  ) {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password, name })
      .expect(201);
    return response.body as {
      user: { id: string; email: string };
      accessToken: string;
    };
  }

  async function createAdmin(email = 'admin@example.com') {
    const registered = await register(email, 'AdminPass123!', 'Admin User');
    const updated = await prisma.user.update({
      where: { id: registered.user.id },
      data: { role: Role.ADMIN },
    });
    const accessToken = await jwtService.signAsync(
      {
        sub: updated.id,
        email: updated.email,
        role: updated.role,
        type: 'access',
      },
      { expiresIn: 900 },
    );
    return {
      id: updated.id,
      email: updated.email,
      accessToken,
      auth: `Bearer ${accessToken}`,
    };
  }

  async function createTable(
    adminAuth: string,
    payload: Record<string, unknown>,
  ) {
    const response = await api()
      .post('/api/v1/tables')
      .set('Authorization', adminAuth)
      .send(payload)
      .expect(201);
    return response.body as {
      id: string;
      name: string;
      capacity: number;
      area: string | null;
      isActive: boolean;
    };
  }

  async function createBooking(opts: {
    tableId: string;
    customerId: string;
    startsAt: Date;
    endsAt: Date;
    status?: BookingStatus;
    paymentDueAt?: Date | null;
  }) {
    return prisma.booking.create({
      data: {
        tableId: opts.tableId,
        customerId: opts.customerId,
        startsAt: opts.startsAt,
        endsAt: opts.endsAt,
        partySize: 2,
        status: opts.status ?? BookingStatus.CONFIRMED,
        depositAmountPaisa: 100_000,
        paymentDueAt: opts.paymentDueAt ?? null,
      },
    });
  }

  it('POST /tables creates tables (admin only), normalizes name and rejects duplicates/validation errors', async () => {
    const admin = await createAdmin();
    const customer = await register();

    const created = await api()
      .post('/api/v1/tables')
      .set('Authorization', admin.auth)
      .send({ name: '  T8  ', capacity: 4, area: ' Window ' })
      .expect(201);
    expect(created.body).toMatchObject({
      name: 'T8',
      capacity: 4,
      area: 'Window',
      isActive: true,
    });
    expect(created.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    const noArea = await api()
      .post('/api/v1/tables')
      .set('Authorization', admin.auth)
      .send({ name: 'T9', capacity: 2 })
      .expect(201);
    expect(noArea.body.area).toBeNull();

    const renamed = await api()
      .patch(`/api/v1/tables/${noArea.body.id}`)
      .set('Authorization', admin.auth)
      .send({ area: 'Terrace' })
      .expect(200);
    expect(renamed.body.area).toBe('Terrace');

    const duplicate = await api()
      .post('/api/v1/tables')
      .set('Authorization', admin.auth)
      .send({ name: 't8', capacity: 2 })
      .expect(409);
    expect(duplicate.body).toMatchObject({
      statusCode: 409,
      code: 'TABLE_NAME_TAKEN',
    });

    for (const payload of [
      { name: 'A', capacity: 2 },
      { name: 'Bad1', capacity: 0 },
      { name: 'Bad2', capacity: 51 },
      { name: 'Bad3', capacity: 'four' },
      { name: 'Bad4', capacity: 2, area: 'x'.repeat(101) },
      { name: 'Bad5', capacity: 2, extra: true },
    ]) {
      await api()
        .post('/api/v1/tables')
        .set('Authorization', admin.auth)
        .send(payload)
        .expect(400);
    }

    const forbidden = await api()
      .post('/api/v1/tables')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .send({ name: 'T10', capacity: 2 })
      .expect(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');

    await api()
      .post('/api/v1/tables')
      .send({ name: 'T10', capacity: 2 })
      .expect(401);
  });

  it('GET /tables paginates/filters and only shows inactive tables to admins', async () => {
    const admin = await createAdmin();
    const customer = await register();

    const t1 = await createTable(admin.auth, {
      name: 'T1',
      capacity: 4,
      area: 'Window',
    });
    const t2 = await createTable(admin.auth, {
      name: 'T2',
      capacity: 2,
      area: 'Terrace',
    });
    const t3 = await createTable(admin.auth, {
      name: 'T3',
      capacity: 6,
      area: 'Window',
    });
    await api()
      .patch(`/api/v1/tables/${t3.id}`)
      .set('Authorization', admin.auth)
      .send({ isActive: false })
      .expect(200);

    const adminList = await api()
      .get('/api/v1/tables')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(adminList.body.meta).toEqual({
      total: 3,
      page: 1,
      limit: 20,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    expect(adminList.body.data.map((t: { name: string }) => t.name)).toEqual([
      'T1',
      'T2',
      'T3',
    ]);

    const adminInactive = await api()
      .get('/api/v1/tables?isActive=false')
      .set('Authorization', admin.auth)
      .expect(200);
    expect(adminInactive.body.data.map((t: { name: string }) => t.name)).toEqual(
      ['T3'],
    );

    const customerList = await api()
      .get('/api/v1/tables?isActive=false')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(customerList.body.meta.total).toBe(2);
    expect(customerList.body.data.map((t: { name: string }) => t.name)).toEqual(
      ['T1', 'T2'],
    );

    const windowArea = await api()
      .get('/api/v1/tables?area=window')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(windowArea.body.data.map((t: { name: string }) => t.name)).toEqual([
      'T1',
    ]);

    const minCapacity = await api()
      .get('/api/v1/tables?minCapacity=3')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(minCapacity.body.data.map((t: { name: string }) => t.name)).toEqual([
      'T1',
    ]);

    const search = await api()
      .get('/api/v1/tables?search=terr')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(search.body.data.map((t: { name: string }) => t.name)).toEqual([
      'T2',
    ]);

    const pageTwo = await api()
      .get('/api/v1/tables?page=2&limit=1')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(pageTwo.body.meta).toMatchObject({
      total: 2,
      page: 2,
      limit: 1,
      totalPages: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(pageTwo.body.data[0].name).toBe('T2');

    for (const query of [
      'isActive=yes',
      'minCapacity=0',
      'minCapacity=51',
      'limit=500',
      'area=',
    ]) {
      await api()
        .get(`/api/v1/tables?${query}`)
        .set('Authorization', `Bearer ${customer.accessToken}`)
        .expect(400);
    }

    expect(t1.name).toBe('T1');
    expect(t2.name).toBe('T2');
    await api().get('/api/v1/tables').expect(401);
  });

  it('GET /tables/:id returns active tables to users but hides inactive tables from non-admins', async () => {
    const admin = await createAdmin();
    const customer = await register();
    const active = await createTable(admin.auth, { name: 'T1', capacity: 4 });
    const inactive = await createTable(admin.auth, { name: 'T2', capacity: 4 });
    await api()
      .patch(`/api/v1/tables/${inactive.id}`)
      .set('Authorization', admin.auth)
      .send({ isActive: false })
      .expect(200);

    const fetched = await api()
      .get(`/api/v1/tables/${active.id}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(fetched.body).toMatchObject({
      id: active.id,
      name: 'T1',
      isActive: true,
    });

    await api()
      .get(`/api/v1/tables/${inactive.id}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(404);

    const adminView = await api()
      .get(`/api/v1/tables/${inactive.id}`)
      .set('Authorization', admin.auth)
      .expect(200);
    expect(adminView.body.isActive).toBe(false);

    const missing = await api()
      .get('/api/v1/tables/00000000-0000-4000-8000-000000000000')
      .set('Authorization', admin.auth)
      .expect(404);
    expect(missing.body.code).toBe('TABLE_NOT_FOUND');

    await api()
      .get('/api/v1/tables/not-a-uuid')
      .set('Authorization', admin.auth)
      .expect(400);

    await api().get(`/api/v1/tables/${active.id}`).expect(401);
  });

  it('PATCH /tables/:id updates fields, clears area, rejects duplicates/empty bodies and is admin-only', async () => {
    const admin = await createAdmin();
    const customer = await register();
    const t1 = await createTable(admin.auth, {
      name: 'T1',
      capacity: 4,
      area: 'Window',
    });
    await createTable(admin.auth, { name: 'T2', capacity: 2 });

    const updated = await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ name: 'T1 Main', capacity: 6, area: 'Terrace' })
      .expect(200);
    expect(updated.body).toMatchObject({
      name: 'T1 Main',
      capacity: 6,
      area: 'Terrace',
      isActive: true,
    });

    const cleared = await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ area: null })
      .expect(200);
    expect(cleared.body.area).toBeNull();

    const blankCleared = await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ area: '   ' })
      .expect(200);
    expect(blankCleared.body.area).toBeNull();

    const duplicate = await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ name: 't2' })
      .expect(409);
    expect(duplicate.body.code).toBe('TABLE_NAME_TAKEN');

    const empty = await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({})
      .expect(400);
    expect(empty.body.code).toBe('NO_UPDATE_FIELDS');

    await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ capacity: 0 })
      .expect(400);

    const missing = await api()
      .patch('/api/v1/tables/00000000-0000-4000-8000-000000000000')
      .set('Authorization', admin.auth)
      .send({ capacity: 4 })
      .expect(404);
    expect(missing.body.code).toBe('TABLE_NOT_FOUND');

    await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', admin.auth)
      .send({ capacity: 4 })
      .expect(200);

    await api()
      .patch(`/api/v1/tables/${t1.id}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .send({ capacity: 4 })
      .expect(403);
  });

  it('PATCH /tables/:id rejects lowering capacity below an upcoming blocking booking', async () => {
    const admin = await createAdmin();
    const customer = await register();
    const table = await createTable(admin.auth, { name: 'T1', capacity: 6 });
    const startsAt = new Date(Date.now() + DAY);
    const booking = await prisma.booking.create({
      data: {
        tableId: table.id,
        customerId: customer.user.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * HOUR),
        partySize: 5,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 250_000,
      },
    });

    const blocked = await api()
      .patch(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .send({ capacity: 4 })
      .expect(409);
    expect(blocked.body.code).toBe('TABLE_CAPACITY_CONFLICT');

    const unchanged = await prisma.table.findUniqueOrThrow({
      where: { id: table.id },
    });
    expect(unchanged.capacity).toBe(6);

    // Other fields can still be edited without triggering the capacity check.
    await api()
      .patch(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .send({ area: 'Terrace' })
      .expect(200);

    // Cancelling the booking releases the capacity constraint.
    await prisma.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.CANCELLED },
    });
    const shrunk = await api()
      .patch(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .send({ capacity: 4 })
      .expect(200);
    expect(shrunk.body.capacity).toBe(4);
  });

  it('DELETE /tables/:id soft-deletes idempotently and hides the table from customers/availability', async () => {
    const admin = await createAdmin();
    const customer = await register();
    const table = await createTable(admin.auth, { name: 'T1', capacity: 4 });

    const deleted = await api()
      .delete(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .expect(204);
    expect(deleted.text).toBe('');

    // Idempotent second delete.
    await api()
      .delete(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .expect(204);

    const stored = await prisma.table.findUnique({
      where: { id: table.id },
    });
    expect(stored?.isActive).toBe(false);

    await api()
      .get(`/api/v1/tables/${table.id}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(404);

    const customerList = await api()
      .get('/api/v1/tables')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(200);
    expect(customerList.body.meta.total).toBe(0);

    const startsAt = new Date(Date.now() + 24 * HOUR);
    const availability = await api()
      .get(
        `/api/v1/tables/availability?startsAt=${startsAt.toISOString()}&endsAt=${new Date(startsAt.getTime() + 2 * HOUR).toISOString()}&partySize=2`,
      )
      .expect(200);
    expect(availability.body.tables).toHaveLength(0);

    const missing = await api()
      .delete('/api/v1/tables/00000000-0000-4000-8000-000000000000')
      .set('Authorization', admin.auth)
      .expect(404);
    expect(missing.body.code).toBe('TABLE_NOT_FOUND');

    await api()
      .delete('/api/v1/tables/not-a-uuid')
      .set('Authorization', admin.auth)
      .expect(400);

    await api()
      .delete(`/api/v1/tables/${table.id}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(403);
  });

  it('blocks table deactivation while upcoming active bookings exist, then allows it once cancelled/expired', async () => {
    const admin = await createAdmin();
    const table = await createTable(admin.auth, { name: 'T1', capacity: 4 });
    const second = await createTable(admin.auth, { name: 'T2', capacity: 4 });

    const startsAt = new Date(Date.now() + 24 * HOUR);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    const confirmed = await createBooking({
      tableId: table.id,
      customerId: admin.id,
      startsAt,
      endsAt,
      status: BookingStatus.CONFIRMED,
    });

    const blockedDelete = await api()
      .delete(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .expect(409);
    expect(blockedDelete.body.code).toBe('TABLE_HAS_UPCOMING_BOOKINGS');

    const blockedPatch = await api()
      .patch(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .send({ isActive: false })
      .expect(409);
    expect(blockedPatch.body.code).toBe('TABLE_HAS_UPCOMING_BOOKINGS');

    await prisma.booking.update({
      where: { id: confirmed.id },
      data: { status: BookingStatus.CANCELLED },
    });

    await api()
      .delete(`/api/v1/tables/${table.id}`)
      .set('Authorization', admin.auth)
      .expect(204);

    // An expired unpaid hold does not block deactivation.
    await createBooking({
      tableId: second.id,
      customerId: admin.id,
      startsAt,
      endsAt,
      status: BookingStatus.PENDING_PAYMENT,
      paymentDueAt: new Date(Date.now() - 5 * MINUTE),
    });
    await api()
      .delete(`/api/v1/tables/${second.id}`)
      .set('Authorization', admin.auth)
      .expect(204);
  });

  it('GET /tables/availability (public) filters by capacity/window/area and ignores expired holds', async () => {
    const admin = await createAdmin();
    const a1 = await createTable(admin.auth, {
      name: 'A1',
      capacity: 4,
      area: 'Window',
    });
    const b1 = await createTable(admin.auth, {
      name: 'B1',
      capacity: 2,
      area: 'Window',
    });
    const c1 = await createTable(admin.auth, {
      name: 'C1',
      capacity: 6,
      area: 'Terrace',
    });
    const d1 = await createTable(admin.auth, {
      name: 'D1',
      capacity: 4,
      area: 'Window',
    });
    const e1 = await createTable(admin.auth, { name: 'E1', capacity: 4 });
    const f1 = await createTable(admin.auth, {
      name: 'F1',
      capacity: 8,
      area: 'Terrace',
    });
    await api()
      .delete(`/api/v1/tables/${e1.id}`)
      .set('Authorization', admin.auth)
      .expect(204);

    const startsAt = new Date(Date.now() + 48 * HOUR);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);

    // A1: overlapping CONFIRMED booking -> blocks.
    await createBooking({
      tableId: a1.id,
      customerId: admin.id,
      startsAt: new Date(startsAt.getTime() + 30 * MINUTE),
      endsAt: new Date(startsAt.getTime() + 90 * MINUTE),
      status: BookingStatus.CONFIRMED,
    });
    // C1: active unpaid hold overlapping the window -> blocks.
    const hold = await createBooking({
      tableId: c1.id,
      customerId: admin.id,
      startsAt,
      endsAt,
      status: BookingStatus.PENDING_PAYMENT,
      paymentDueAt: new Date(Date.now() + 10 * MINUTE),
    });
    // D1: expired unpaid hold overlapping -> ignored; plus a CONFIRMED
    // booking that starts exactly at endsAt (touching edges do not overlap).
    await createBooking({
      tableId: d1.id,
      customerId: admin.id,
      startsAt: new Date(startsAt.getTime() + 15 * MINUTE),
      endsAt: new Date(startsAt.getTime() + 45 * MINUTE),
      status: BookingStatus.PENDING_PAYMENT,
      paymentDueAt: new Date(Date.now() - 5 * MINUTE),
    });
    await createBooking({
      tableId: d1.id,
      customerId: admin.id,
      startsAt: endsAt,
      endsAt: new Date(endsAt.getTime() + 2 * HOUR),
      status: BookingStatus.CONFIRMED,
    });

    const windowResponse = await api()
      .get(
        `/api/v1/tables/availability?startsAt=${startsAt.toISOString()}&endsAt=${endsAt.toISOString()}&partySize=4`,
      )
      .expect(200);
    expect(windowResponse.body).toMatchObject({
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      partySize: 4,
      area: null,
    });
    expect(
      windowResponse.body.tables.map((t: { name: string }) => t.name),
    ).toEqual(['D1', 'F1']);
    expect(
      windowResponse.body.tables.map((t: { name: string }) => t.name),
    ).not.toContain('E1');
    expect(b1.name).toBe('B1');

    const smallParty = await api()
      .get(
        `/api/v1/tables/availability?startsAt=${startsAt.toISOString()}&endsAt=${endsAt.toISOString()}&partySize=1`,
      )
      .expect(200);
    expect(
      smallParty.body.tables.map((t: { name: string }) => t.name),
    ).toEqual(['B1', 'D1', 'F1']);

    const terrace = await api()
      .get(
        `/api/v1/tables/availability?startsAt=${startsAt.toISOString()}&endsAt=${endsAt.toISOString()}&partySize=4&area=terrace`,
      )
      .expect(200);
    expect(terrace.body.area).toBe('terrace');
    expect(terrace.body.tables.map((t: { name: string }) => t.name)).toEqual([
      'F1',
    ]);

    // Once the hold on C1 expires it no longer blocks availability.
    await prisma.booking.update({
      where: { id: hold.id },
      data: { paymentDueAt: new Date(Date.now() - MINUTE) },
    });
    const afterExpiry = await api()
      .get(
        `/api/v1/tables/availability?startsAt=${startsAt.toISOString()}&endsAt=${endsAt.toISOString()}&partySize=4`,
      )
      .expect(200);
    expect(
      afterExpiry.body.tables.map((t: { name: string }) => t.name),
    ).toEqual(['D1', 'C1', 'F1']);
  });

  it('GET /tables/availability validates the window and party size', async () => {
    const startsAt = new Date(Date.now() + 24 * HOUR);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);
    const query = (overrides: Record<string, string | number>) => {
      const params = new URLSearchParams({
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: '2',
        ...Object.fromEntries(
          Object.entries(overrides).map(([k, v]) => [k, String(v)]),
        ),
      });
      return `/api/v1/tables/availability?${params.toString()}`;
    };

    await api().get(query({})).expect(200);

    for (const overrides of [
      { startsAt: new Date(Date.now() - HOUR).toISOString(), endsAt: new Date(Date.now() + HOUR).toISOString() },
      { endsAt: startsAt.toISOString() },
      { endsAt: new Date(startsAt.getTime() + 15 * MINUTE).toISOString() },
      { endsAt: new Date(startsAt.getTime() + 13 * HOUR).toISOString() },
      { startsAt: 'not-a-date' },
      { partySize: '0' },
      { partySize: '51' },
      { partySize: 'two' },
      { extra: 'nope' },
    ]) {
      await api().get(query(overrides)).expect(400);
    }
  });
});
