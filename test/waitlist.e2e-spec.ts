import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { BookingStatus, WaitlistStatus } from '../src/generated/prisma/client';
import { WaitlistService } from '../src/modules/waitlist/waitlist.service';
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

describe('Waitlist single hold (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let waitlistService: WaitlistService;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    waitlistService = app.get(WaitlistService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  async function register(email: string, name = 'Guest') {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  it('notifies only one waiting guest when a slot opens, and gives a 30-minute hold', async () => {
    const holder = await register('holder@example.com', 'Holder');
    const first = await register('first@example.com', 'First');
    const second = await register('second@example.com', 'Second');
    const table = await prisma.table.create({
      data: { name: 'T1', capacity: 4 },
    });
    const { startsAt, endsAt } = futureSlot();

    const booking = await prisma.booking.create({
      data: {
        tableId: table.id,
        customerId: holder.id,
        startsAt,
        endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
      },
    });

    const firstEntry = await prisma.waitlistEntry.create({
      data: {
        branchId: '00000000-0000-4000-8000-000000000001',
        customerId: first.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });
    const secondEntry = await prisma.waitlistEntry.create({
      data: {
        branchId: '00000000-0000-4000-8000-000000000001',
        customerId: second.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });

    await api()
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', holder.auth)
      .send({})
      .expect(200);

    const entries = await prisma.waitlistEntry.findMany({
      orderBy: { createdAt: 'asc' },
    });
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const oldest = byId.get(firstEntry.id)!;
    const newest = byId.get(secondEntry.id)!;

    expect([oldest.status, newest.status].sort()).toEqual(
      [WaitlistStatus.NOTIFIED, WaitlistStatus.WAITING].sort(),
    );
    const notified = entries.find(
      (entry) => entry.status === WaitlistStatus.NOTIFIED,
    )!;
    expect(notified.notifiedAt).toBeTruthy();
    expect(notified.expiresAt).toBeTruthy();
    const holdMs = notified.expiresAt!.getTime() - notified.notifiedAt!.getTime();
    expect(holdMs).toBe(30 * MINUTE);
   });

  it('does not let concurrent freed-slot calls claim the same guest twice', async () => {
    const first = await register('first@example.com', 'First');
    const second = await register('second@example.com', 'Second');
    const { startsAt, endsAt } = futureSlot();
    const branchId = '00000000-0000-4000-8000-000000000001';

    await prisma.waitlistEntry.create({
      data: {
        branchId,
        customerId: first.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });
    await prisma.waitlistEntry.create({
      data: {
        branchId,
        customerId: second.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });

    const results = await Promise.all([
      waitlistService.notifyForFreedSlot({
        branchId,
        startsAt,
        endsAt,
        capacity: 4,
      }),
      waitlistService.notifyForFreedSlot({
        branchId,
        startsAt,
        endsAt,
        capacity: 4,
      }),
    ]);

    // One call claims one guest; the other finds nothing left or claims the
    // second guest for its own freed slot. Same single window: at most one
    // guest may hold this slot.
    const entries = await prisma.waitlistEntry.findMany();
    const notified = entries.filter(
      (entry) => entry.status === WaitlistStatus.NOTIFIED,
    );
    expect(results.reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(1);
    expect(notified).toHaveLength(1);
  });

  it('releases an expired hold and lets the next waiting guest be notified', async () => {
    const first = await register('first@example.com', 'First');
    const second = await register('second@example.com', 'Second');
    const table = await prisma.table.create({
      data: { name: 'T1', capacity: 4 },
    });
    const { startsAt, endsAt } = futureSlot();
    const branchId = '00000000-0000-4000-8000-000000000001';

    const booking = await prisma.booking.create({
      data: {
        tableId: table.id,
        customerId: first.id,
        startsAt,
        endsAt,
        partySize: 2,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
      },
    });
    const firstEntry = await prisma.waitlistEntry.create({
      data: {
        branchId,
        customerId: first.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });
    await prisma.waitlistEntry.create({
      data: {
        branchId,
        customerId: second.id,
        partySize: 2,
        startsAt,
        endsAt,
      },
    });

    await api()
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', first.auth)
      .send({})
      .expect(200);

    // Expire the first hold manually, then free the slot again.
    await prisma.waitlistEntry.update({
      where: { id: firstEntry.id },
      data: { expiresAt: new Date(Date.now() - MINUTE) },
    });

    const claimed = await waitlistService.notifyForFreedSlot({
      branchId,
      startsAt,
      endsAt,
      capacity: 4,
    });
    expect(claimed).toBe(1);

    const entries = await prisma.waitlistEntry.findMany();
    const statuses = entries.map((entry) => entry.status);
    expect(statuses.filter((s) => s === WaitlistStatus.NOTIFIED)).toHaveLength(1);
    expect(statuses.filter((s) => s === WaitlistStatus.WAITING)).toHaveLength(0);
    expect(statuses.filter((s) => s === WaitlistStatus.EXPIRED)).toHaveLength(1);
  });
});
