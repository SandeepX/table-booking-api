import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { Role, User } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  PublicUser,
  toPublicUser,
  UsersRepository,
} from './users.repository';
import { UsersService } from './users.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

const baseUser: User = {
  id: USER_ID,
  email: 'customer@example.com',
  passwordHash: '$argon2id$stored-hash',
  googleId: null,
  name: 'Test Customer',
  phone: null,
  role: Role.CUSTOMER,
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const adminUser: User = {
  ...baseUser,
  id: ADMIN_ID,
  email: 'admin@example.com',
  role: Role.ADMIN,
};

const adminActor: AuthenticatedUser = {
  id: ADMIN_ID,
  email: 'admin@example.com',
  role: 'ADMIN',
};

const publicUser = (user: User): PublicUser => toPublicUser(user);

function makeRepo() {
  return {
    findByEmail: jest.fn(),
    findByGoogleId: jest.fn(),
    findById: jest.fn(),
    findPublicById: jest.fn(),
    create: jest.fn(),
    linkGoogleAccount: jest.fn(),
    updateProfile: jest.fn(),
    updatePasswordHash: jest.fn(),
    list: jest.fn(),
    countActiveAdmins: jest.fn(),
    adminUpdate: jest.fn(),
    deactivate: jest.fn(),
  } as unknown as jest.Mocked<UsersRepository>;
}

describe('UsersService', () => {
  let repo: jest.Mocked<UsersRepository>;
  let service: UsersService;

  beforeEach(() => {
    repo = makeRepo();
    service = new UsersService(repo);
    jest.restoreAllMocks();
  });

  describe('getMe', () => {
    it('returns the public profile', async () => {
      repo.findPublicById.mockResolvedValue(publicUser(baseUser));
      await expect(service.getMe(USER_ID)).resolves.toEqual(
        publicUser(baseUser),
      );
    });

    it('rejects missing and inactive users', async () => {
      repo.findPublicById.mockResolvedValue(null);
      await expect(service.getMe(USER_ID)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      repo.findPublicById.mockResolvedValue(
        publicUser({ ...baseUser, isActive: false }),
      );
      await expect(service.getMe(USER_ID)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('updateMe', () => {
    it('rejects an empty update body', async () => {
      repo.findPublicById.mockResolvedValue(publicUser(baseUser));
      await expect(service.updateMe(USER_ID, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repo.updateProfile).not.toHaveBeenCalled();
    });

    it('updates only the provided fields and allows clearing phone', async () => {
      repo.findPublicById.mockResolvedValue(publicUser(baseUser));
      const updated = publicUser({ ...baseUser, phone: null });
      repo.updateProfile.mockResolvedValue(updated);

      const result = await service.updateMe(USER_ID, { phone: null });

      expect(repo.updateProfile).toHaveBeenCalledWith(USER_ID, {
        phone: null,
      });
      expect(result.phone).toBeNull();

      repo.updateProfile.mockResolvedValue(
        publicUser({ ...baseUser, name: 'New Name' }),
      );
      await service.updateMe(USER_ID, { name: 'New Name' });
      expect(repo.updateProfile).toHaveBeenLastCalledWith(USER_ID, {
        name: 'New Name',
      });
    });
  });

  describe('changePassword', () => {
    it('requires currentPassword when the account already has a password', async () => {
      repo.findById.mockResolvedValue(baseUser);
      await expect(
        service.changePassword(USER_ID, { newPassword: 'NewStrongPass123!' }),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'CURRENT_PASSWORD_REQUIRED' },
      });
      expect(repo.updatePasswordHash).not.toHaveBeenCalled();
    });

    it('rejects an incorrect current password', async () => {
      repo.findById.mockResolvedValue(baseUser);
      jest.spyOn(argon2, 'verify').mockResolvedValue(false);

      await expect(
        service.changePassword(USER_ID, {
          currentPassword: 'WrongOldPass123!',
          newPassword: 'NewStrongPass123!',
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'INVALID_CURRENT_PASSWORD' },
      });
      expect(repo.updatePasswordHash).not.toHaveBeenCalled();
    });

    it('hashes and saves a new password when the current one matches', async () => {
      repo.findById.mockResolvedValue(baseUser);
      const verify = jest.spyOn(argon2, 'verify').mockResolvedValue(true);
      const hash = jest
        .spyOn(argon2, 'hash')
        .mockResolvedValue('$argon2id$new-hash');
      repo.updatePasswordHash.mockResolvedValue(undefined);

      await service.changePassword(USER_ID, {
        currentPassword: 'OldPass123!',
        newPassword: 'NewStrongPass123!',
      });

      expect(verify).toHaveBeenCalledWith(
        baseUser.passwordHash,
        'OldPass123!',
      );
      expect(hash).toHaveBeenCalledWith('NewStrongPass123!', {
        type: argon2.argon2id,
      });
      expect(repo.updatePasswordHash).toHaveBeenCalledWith(
        USER_ID,
        '$argon2id$new-hash',
      );
    });

    it('lets a Google-only account set a first password without currentPassword', async () => {
      repo.findById.mockResolvedValue({ ...baseUser, passwordHash: null });
      const hash = jest
        .spyOn(argon2, 'hash')
        .mockResolvedValue('$argon2id$new-hash');
      repo.updatePasswordHash.mockResolvedValue(undefined);

      await service.changePassword(USER_ID, {
        newPassword: 'NewStrongPass123!',
      });

      expect(hash).toHaveBeenCalled();
      expect(repo.updatePasswordHash).toHaveBeenCalledWith(
        USER_ID,
        '$argon2id$new-hash',
      );
    });
  });

  describe('list', () => {
    it('applies pagination and filters and builds metadata', async () => {
      const user = publicUser(baseUser);
      repo.list.mockResolvedValue({ users: [user], total: 45 });

      const result = await service.list({
        page: 2,
        limit: 20,
        role: Role.CUSTOMER,
        isActive: true,
        search: 'test',
      });

      expect(repo.list).toHaveBeenCalledWith({
        skip: 20,
        take: 20,
        role: Role.CUSTOMER,
        isActive: true,
        search: 'test',
      });
      expect(result).toEqual({
        data: [user],
        meta: {
          total: 45,
          page: 2,
          limit: 20,
          totalPages: 3,
          hasNextPage: true,
          hasPreviousPage: true,
        },
      });
    });
  });

  describe('getById', () => {
    it('returns a user or throws 404', async () => {
      const user = publicUser(baseUser);
      repo.findPublicById.mockResolvedValue(user);
      await expect(service.getById(USER_ID)).resolves.toEqual(user);

      repo.findPublicById.mockResolvedValue(null);
      await expect(service.getById(USER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('adminUpdate', () => {
    it('rejects an empty update body', async () => {
      await expect(
        service.adminUpdate(USER_ID, {}, adminActor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.findById).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown user', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(
        service.adminUpdate(USER_ID, { role: Role.STAFF }, adminActor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('prevents an admin from changing their own role or deactivating themselves', async () => {
      repo.findById.mockResolvedValue(adminUser);

      await expect(
        service.adminUpdate(ADMIN_ID, { role: Role.CUSTOMER }, adminActor),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'SELF_ROLE_CHANGE_NOT_ALLOWED' },
      });

      await expect(
        service.adminUpdate(ADMIN_ID, { isActive: false }, adminActor),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'SELF_DEACTIVATION_NOT_ALLOWED' },
      });
    });

    it('prevents removing the last active admin', async () => {
      repo.findById.mockResolvedValue(baseUser);
      const otherAdmin = publicUser({ ...baseUser, role: Role.ADMIN });
      repo.countActiveAdmins.mockResolvedValue(1);
      const targetAdmin = { ...baseUser, role: Role.ADMIN };

      repo.findById.mockResolvedValue(targetAdmin);
      await expect(
        service.adminUpdate(USER_ID, { isActive: false }, adminActor),
      ).rejects.toBeInstanceOf(ConflictException);

      repo.adminUpdate.mockResolvedValue(otherAdmin);
      repo.countActiveAdmins.mockResolvedValue(2);
      await expect(
        service.adminUpdate(USER_ID, { isActive: false }, adminActor),
      ).resolves.toEqual(otherAdmin);
    });

    it('delegates valid updates to the repository', async () => {
      repo.findById.mockResolvedValue(baseUser);
      const updated = publicUser({ ...baseUser, role: Role.STAFF });
      repo.adminUpdate.mockResolvedValue(updated);

      const result = await service.adminUpdate(
        USER_ID,
        { role: Role.STAFF, name: 'Staff Member' },
        adminActor,
      );

      expect(repo.adminUpdate).toHaveBeenCalledWith(USER_ID, {
        role: Role.STAFF,
        name: 'Staff Member',
      });
      expect(result.role).toBe(Role.STAFF);
    });
  });

  describe('deactivate', () => {
    it('prevents self-deactivation', async () => {
      await expect(service.deactivate(ADMIN_ID, adminActor)).rejects.toMatchObject(
        {
          status: 400,
          response: { errorCode: 'SELF_DEACTIVATION_NOT_ALLOWED' },
        },
      );
      expect(repo.deactivate).not.toHaveBeenCalled();
    });

    it('returns 404 for unknown users', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(service.deactivate(USER_ID, adminActor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('deactivates a customer and is idempotent for already-inactive users', async () => {
      repo.findById.mockResolvedValue(baseUser);
      repo.deactivate.mockResolvedValue(undefined);
      await service.deactivate(USER_ID, adminActor);
      expect(repo.deactivate).toHaveBeenCalledWith(USER_ID);

      repo.deactivate.mockClear();
      repo.findById.mockResolvedValue({ ...baseUser, isActive: false });
      await service.deactivate(USER_ID, adminActor);
      expect(repo.deactivate).not.toHaveBeenCalled();
    });

    it('prevents deactivating the last active admin', async () => {
      repo.findById.mockResolvedValue({ ...baseUser, role: Role.ADMIN });
      repo.countActiveAdmins.mockResolvedValue(1);
      await expect(
        service.deactivate(USER_ID, adminActor),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(repo.deactivate).not.toHaveBeenCalled();
    });
  });
});
