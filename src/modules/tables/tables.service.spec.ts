import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Role, Table } from '../../generated/prisma/client';
import {
  TableCapacityConflictError,
  TableHasUpcomingBookingsError,
  TablesRepository,
} from './tables.repository';
import { TablesService } from './tables.service';

const TABLE_ID = '11111111-1111-4111-8111-111111111111';

const baseTable: Table = {
  id: TABLE_ID,
  name: 'T1',
  capacity: 4,
  area: 'Window',
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const adminActor: AuthenticatedUser = {
  id: 'admin-id',
  email: 'admin@example.com',
  role: 'ADMIN',
};

const customerActor: AuthenticatedUser = {
  id: 'customer-id',
  email: 'customer@example.com',
  role: 'CUSTOMER',
};

function makeRepo() {
  return {
    findById: jest.fn(),
    findByNameInsensitive: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    list: jest.fn(),
    findAvailable: jest.fn(),
    countUpcomingBlockingBookings: jest.fn(),
    deactivate: jest.fn(),
  } as unknown as jest.Mocked<TablesRepository>;
}

describe('TablesService', () => {
  let repo: jest.Mocked<TablesRepository>;
  let service: TablesService;

  beforeEach(() => {
    repo = makeRepo();
    service = new TablesService(repo);
  });

  describe('create', () => {
    it('trims the name and creates a table', async () => {
      repo.findByNameInsensitive.mockResolvedValue(null);
      repo.create.mockResolvedValue(baseTable);

      const result = await service.create({
        name: '  T1 ',
        capacity: 4,
        area: 'Window',
      });

      expect(repo.findByNameInsensitive).toHaveBeenCalledWith('T1');
      expect(repo.create).toHaveBeenCalledWith({
        name: 'T1',
        capacity: 4,
        area: 'Window',
      });
      expect(result).toBe(baseTable);
    });

    it('rejects duplicate names case-insensitively with 409', async () => {
      repo.findByNameInsensitive.mockResolvedValue(baseTable);

      await expect(
        service.create({ name: 't1', capacity: 2 }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_NAME_TAKEN' },
      });
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('maps a racing unique violation to 409 TABLE_NAME_TAKEN', async () => {
      repo.findByNameInsensitive.mockResolvedValue(null);
      repo.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.create({ name: 'T1', capacity: 2 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('defaults area to null when omitted', async () => {
      repo.findByNameInsensitive.mockResolvedValue(null);
      repo.create.mockResolvedValue({ ...baseTable, area: null });

      await service.create({ name: 'T1', capacity: 4 });

      expect(repo.create).toHaveBeenCalledWith({
        name: 'T1',
        capacity: 4,
        area: null,
      });
    });
  });

  describe('list', () => {
    it('lets admins filter by isActive and paginates with metadata', async () => {
      repo.list.mockResolvedValue({ tables: [baseTable], total: 25 });

      const result = await service.list(
        { page: 2, limit: 10, isActive: false, area: 'Window', minCapacity: 2, search: 't' },
        adminActor,
      );

      expect(repo.list).toHaveBeenCalledWith({
        skip: 10,
        take: 10,
        isActive: false,
        area: 'Window',
        minCapacity: 2,
        search: 't',
      });
      expect(result.meta).toEqual({
        total: 25,
        page: 2,
        limit: 10,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: true,
      });
    });

    it('forces active-only listing for non-admin users', async () => {
      repo.list.mockResolvedValue({ tables: [], total: 0 });

      await service.list({ page: 1, limit: 20, isActive: false }, customerActor);

      expect(repo.list).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: true }),
      );
    });

    it('returns undefined isActive for admins who did not filter', async () => {
      repo.list.mockResolvedValue({ tables: [], total: 0 });

      await service.list({ page: 1, limit: 20 }, adminActor);

      expect(repo.list).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: undefined }),
      );
    });
  });

  describe('getById', () => {
    it('returns an active table to any authenticated user', async () => {
      repo.findById.mockResolvedValue(baseTable);
      await expect(service.getById(TABLE_ID, customerActor)).resolves.toBe(
        baseTable,
      );
    });

    it('hides inactive tables from non-admins', async () => {
      repo.findById.mockResolvedValue({ ...baseTable, isActive: false });

      await expect(service.getById(TABLE_ID, customerActor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.getById(TABLE_ID, adminActor)).resolves.toMatchObject(
        { isActive: false },
      );
    });

    it('throws 404 for an unknown table', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(service.getById(TABLE_ID, adminActor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('rejects an empty update body', async () => {
      await expect(service.update(TABLE_ID, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repo.findById).not.toHaveBeenCalled();
    });

    it('throws 404 for an unknown table', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(
        service.update(TABLE_ID, { capacity: 6 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects renaming to another table name (case-insensitive)', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.findByNameInsensitive.mockResolvedValue({
        ...baseTable,
        id: 'other-id',
        name: 'T2',
      });

      await expect(
        service.update(TABLE_ID, { name: 't2' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_NAME_TAKEN' },
      });
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('allows keeping the same name and excludes the table itself from duplicate lookup', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.findByNameInsensitive.mockResolvedValue(null);
      repo.update.mockResolvedValue(baseTable);

      await service.update(TABLE_ID, { name: ' T1 ', capacity: 6 });

      expect(repo.findByNameInsensitive).toHaveBeenCalledWith('T1', TABLE_ID);
      expect(repo.update).toHaveBeenCalledWith(TABLE_ID, {
        name: 'T1',
        capacity: 6,
      });
    });

    it('clears area when null is sent', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.update.mockResolvedValue({ ...baseTable, area: null });

      await service.update(TABLE_ID, { area: null });

      expect(repo.update).toHaveBeenCalledWith(TABLE_ID, { area: null });
    });

    it('blocks deactivation while upcoming active bookings exist', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.countUpcomingBlockingBookings.mockResolvedValue(2);

      await expect(
        service.update(TABLE_ID, { isActive: false }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_HAS_UPCOMING_BOOKINGS' },
      });
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('allows deactivation when no blocking bookings remain and skips the check on reactivation', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.countUpcomingBlockingBookings.mockResolvedValue(0);
      repo.update.mockResolvedValue({ ...baseTable, isActive: false });

      await service.update(TABLE_ID, { isActive: false });
      expect(repo.update).toHaveBeenCalledWith(TABLE_ID, { isActive: false });

      repo.update.mockClear();
      repo.countUpcomingBlockingBookings.mockClear();
      repo.findById.mockResolvedValue({ ...baseTable, isActive: false });
      repo.update.mockResolvedValue(baseTable);

      await service.update(TABLE_ID, { isActive: true });
      expect(repo.countUpcomingBlockingBookings).not.toHaveBeenCalled();
      expect(repo.update).toHaveBeenCalledWith(TABLE_ID, { isActive: true });
    });

    it('maps a capacity shrink conflict to 409 TABLE_CAPACITY_CONFLICT', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.update.mockRejectedValue(new TableCapacityConflictError(TABLE_ID));

      await expect(
        service.update(TABLE_ID, { capacity: 2 }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_CAPACITY_CONFLICT' },
      });
    });

    it('maps a racing deactivation conflict to 409 TABLE_HAS_UPCOMING_BOOKINGS', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.update.mockRejectedValue(new TableHasUpcomingBookingsError(TABLE_ID));

      await expect(
        service.update(TABLE_ID, { isActive: false }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_HAS_UPCOMING_BOOKINGS' },
      });
    });

    it('maps a racing unique violation to 409 TABLE_NAME_TAKEN', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.findByNameInsensitive.mockResolvedValue(null);
      repo.update.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.update(TABLE_ID, { name: 'T9' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('deactivate', () => {
    it('throws 404 for an unknown table', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(service.deactivate(TABLE_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('is idempotent for an already inactive table without checking bookings', async () => {
      repo.findById.mockResolvedValue({ ...baseTable, isActive: false });

      await service.deactivate(TABLE_ID);

      expect(repo.countUpcomingBlockingBookings).not.toHaveBeenCalled();
      expect(repo.deactivate).not.toHaveBeenCalled();
    });

    it('rejects deactivation when upcoming active bookings exist', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.countUpcomingBlockingBookings.mockResolvedValue(1);

      await expect(service.deactivate(TABLE_ID)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(repo.deactivate).not.toHaveBeenCalled();
    });

    it('soft-deletes the table when clear', async () => {
      repo.findById.mockResolvedValue(baseTable);
      repo.countUpcomingBlockingBookings.mockResolvedValue(0);
      repo.deactivate.mockResolvedValue(undefined);

      await service.deactivate(TABLE_ID);

      expect(repo.deactivate).toHaveBeenCalledWith(TABLE_ID);
    });
  });

  describe('getAvailability', () => {
    const future = (minutesFromNow: number) =>
      new Date(Date.now() + minutesFromNow * 60_000).toISOString();

    it('rejects startsAt in the past', async () => {
      await expect(
        service.getAvailability({
          startsAt: future(-60),
          endsAt: future(60),
          partySize: 2,
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'INVALID_TIME_WINDOW' },
      });
    });

    it('rejects endsAt not after startsAt', async () => {
      await expect(
        service.getAvailability({
          startsAt: future(120),
          endsAt: future(120),
          partySize: 2,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects windows shorter than 30 minutes or longer than 12 hours', async () => {
      await expect(
        service.getAvailability({
          startsAt: future(60),
          endsAt: future(75),
          partySize: 2,
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'INVALID_TIME_WINDOW' },
      });

      await expect(
        service.getAvailability({
          startsAt: future(60),
          endsAt: future(60 + 12 * 60 + 1),
          partySize: 2,
        }),
      ).rejects.toMatchObject({
        response: { errorCode: 'INVALID_TIME_WINDOW' },
      });
    });

    it('queries available tables with parsed dates and returns the window', async () => {
      repo.findAvailable.mockResolvedValue([baseTable]);
      const startsAt = future(60);
      const endsAt = future(180);

      const result = await service.getAvailability({
        startsAt,
        endsAt,
        partySize: 4,
        area: 'Window',
      });

      expect(repo.findAvailable).toHaveBeenCalledWith({
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        partySize: 4,
        area: 'Window',
        now: expect.any(Date),
      });
      expect(result).toEqual({
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        partySize: 4,
        area: 'Window',
        tables: [baseTable],
      });
    });

    it('normalizes a missing area to null', async () => {
      repo.findAvailable.mockResolvedValue([]);
      const result = await service.getAvailability({
        startsAt: future(60),
        endsAt: future(120),
        partySize: 2,
      });
      expect(result.area).toBeNull();
      expect(result.tables).toEqual([]);
    });
  });
});
