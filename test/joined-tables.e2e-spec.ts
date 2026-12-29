import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { BookingStatus } from '../src/generated/prisma/client';
import { createTestApp, resetDatabase } from './helpers/test-app';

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

function isOverlapError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('booking_table_no_overlap') || text.includes('23P01');
}

async function expectOverlapRejected(promise: Promise<unknown>): Promise<void> {
  let error: unknown;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeDefined();
  expect(isOverlapError(error)).toBe(true);
}

describe('Joined table overlap protection (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  async function register(email: string, name = 'Test Customer') {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function makeTable(name: string, capacity = 4) {
    return prisma.table.create({ data: { name, capacity } });
  }

  it('blocks overlap on a joined table at database level', async () => {
    const customer = await register('customer@example.com');
    const t1 = await makeTable('T1', 4);
    const t2 = await makeTable('T2', 4);
    const t3 = await makeTable('T3', 4);
    const { startsAt, endsAt } = futureSlot();
    const nextSlot = futureSlot(4);

    const first = await prisma.booking.create({
      data: {
        tableId: t1.id,
        customerId: customer.id,
        startsAt,
        endsAt,
        partySize: 6,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
        joinedTables: { create: [{ tableId: t2.id }] },
      },
    });

    // Another booking whose PRIMARY table is the joined table T2.
    await expectOverlapRejected(
      prisma.booking.create({
        data: {
          tableId: t2.id,
          customerId: customer.id,
          startsAt: new Date(startsAt.getTime() + 30 * MINUTE),
          endsAt: new Date(endsAt.getTime() + 30 * MINUTE),
          partySize: 2,
          status: BookingStatus.CONFIRMED,
          depositAmountPaisa: 0,
        },
      }),
    );

    // Another booking that only JOINS the already-joined table T2.
    await expectOverlapRejected(
      prisma.booking.create({
        data: {
          tableId: t3.id,
          customerId: customer.id,
          startsAt,
          endsAt,
          partySize: 6,
          status: BookingStatus.CONFIRMED,
          depositAmountPaisa: 0,
          joinedTables: { create: [{ tableId: t2.id }] },
        },
      }),
    );

    // Adjacent slots on T2 are still allowed.
    await prisma.booking.create({
      data: {
        tableId: t2.id,
        customerId: customer.id,
        startsAt: endsAt,
        endsAt: new Date(endsAt.getTime() + 2 * HOUR),
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
      },
    });

    // Moving the first booking to a time that clashes on its joined table T2
    // is rejected too.
    await expect(
      prisma.booking.update({
        where: { id: first.id },
        data: { startsAt: nextSlot.startsAt, endsAt: nextSlot.endsAt },
      }),
    ).resolves.toBeTruthy();
    await expectOverlapRejected(
      prisma.booking.update({
        where: { id: first.id },
        data: {
          startsAt: new Date(endsAt.getTime() + 30 * MINUTE),
          endsAt: new Date(endsAt.getTime() + 90 * MINUTE),
        },
      }),
    );
  });

  it('returns 409 through the API when a requested table is held by another booking group', async () => {
    const owner = await register('owner@example.com');
    const other = await register('other@example.com');
    const t1 = await makeTable('T1', 4);
    const t2 = await makeTable('T2', 4);
    const t3 = await makeTable('T3', 4);
    const { startsAt, endsAt } = futureSlot();

    await prisma.booking.create({
      data: {
        tableId: t1.id,
        customerId: owner.id,
        startsAt,
        endsAt,
        partySize: 6,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
        joinedTables: { create: [{ tableId: t2.id }] },
      },
    });

    // T2 is occupied only as a joined table of the first booking.
    const conflict = await api()
      .post('/api/v1/bookings')
      .set('Authorization', other.auth)
      .send({
        tableId: t2.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(409);
    expect(conflict.body.code).toBe('BOOKING_CONFLICT');

    // A different table is free.
    await api()
      .post('/api/v1/bookings')
      .set('Authorization', other.auth)
      .send({
        tableId: t3.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 2,
      })
      .expect(201);
  });

  it('serializes concurrent writes across joined tables so only one wins', async () => {
    const customer = await register('customer@example.com');
    const t1 = await makeTable('T1', 4);
    const t2 = await makeTable('T2', 4);
    const t3 = await makeTable('T3', 4);
    const { startsAt, endsAt } = futureSlot();

    const results = await Promise.allSettled([
      prisma.booking.create({
        data: {
          tableId: t1.id,
          customerId: customer.id,
          startsAt,
          endsAt,
          partySize: 6,
          status: BookingStatus.CONFIRMED,
          depositAmountPaisa: 0,
          joinedTables: { create: [{ tableId: t2.id }] },
        },
      }),
      prisma.booking.create({
        data: {
          tableId: t3.id,
          customerId: customer.id,
          startsAt,
          endsAt,
          partySize: 6,
          status: BookingStatus.CONFIRMED,
          depositAmountPaisa: 0,
          joinedTables: { create: [{ tableId: t2.id }] },
        },
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(isOverlapError((rejected[0] as PromiseRejectedResult).reason)).toBe(
      true,
    );
    expect(await prisma.booking.count()).toBe(1);

  });
});
