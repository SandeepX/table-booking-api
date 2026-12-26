import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { Role } from '../src/generated/prisma/client';
import { createTestApp, resetDatabase } from './helpers/test-app';

describe('Users (e2e)', () => {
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
      user: { id: string; email: string; role: string };
      accessToken: string;
      refreshToken: string;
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
    return { id: updated.id, accessToken };
  }

  it('PATCH /users/me updates own profile and validates fields', async () => {
    const registered = await register(
      'profile@example.com',
      'StrongPass123!',
      'Initial Name',
    );
    const auth = `Bearer ${registered.accessToken}`;

    const updated = await api()
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({ name: 'Updated Name', phone: '+9779800000000' })
      .expect(200);
    expect(updated.body).toMatchObject({
      email: 'profile@example.com',
      name: 'Updated Name',
      phone: '+9779800000000',
      role: 'CUSTOMER',
    });
    expect(updated.body).not.toHaveProperty('passwordHash');

    const fetched = await api()
      .get('/api/v1/users/me')
      .set('Authorization', auth)
      .expect(200);
    expect(fetched.body.name).toBe('Updated Name');
    expect(fetched.body.phone).toBe('+9779800000000');

    const cleared = await api()
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({ phone: null })
      .expect(200);
    expect(cleared.body.phone).toBeNull();

    const empty = await api()
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({})
      .expect(400);
    expect(empty.body.code).toBe('NO_UPDATE_FIELDS');

    await api()
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({ phone: '123' })
      .expect(400);

    const unauthenticated = await api().get('/api/v1/users/me').expect(401);
    expect(unauthenticated.body.code).toBe('MISSING_TOKEN');
  });

  it('PATCH /users/me/password verifies the current password and revokes refresh tokens', async () => {
    const registered = await register(
      'password@example.com',
      'StrongPass123!',
      'Password User',
    );
    const auth = `Bearer ${registered.accessToken}`;

    const missing = await api()
      .patch('/api/v1/users/me/password')
      .set('Authorization', auth)
      .send({ newPassword: 'NewStrongPass123!' })
      .expect(400);
    expect(missing.body.code).toBe('CURRENT_PASSWORD_REQUIRED');

    const wrong = await api()
      .patch('/api/v1/users/me/password')
      .set('Authorization', auth)
      .send({
        currentPassword: 'WrongPass123!',
        newPassword: 'NewStrongPass123!',
      })
      .expect(400);
    expect(wrong.body.code).toBe('INVALID_CURRENT_PASSWORD');

    await api()
      .patch('/api/v1/users/me/password')
      .set('Authorization', auth)
      .send({
        currentPassword: 'StrongPass123!',
        newPassword: 'NewStrongPass123!',
      })
      .expect(204);

    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'password@example.com', password: 'StrongPass123!' })
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'password@example.com', password: 'NewStrongPass123!' })
      .expect(200);

    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: registered.refreshToken })
      .expect(401);
  });

  it('GET /users lists and filters users for admins only', async () => {
    const admin = await createAdmin();
    const alice = await register(
      'alice@example.com',
      'StrongPass123!',
      'Alice Sharma',
    );
    await register('bob@example.com', 'StrongPass123!', 'Bob Thapa');
    await register('carol@example.com', 'StrongPass123!', 'Carol Rai');
    const adminAuth = `Bearer ${admin.accessToken}`;

    const pageOne = await api()
      .get('/api/v1/users?page=1&limit=2&role=CUSTOMER')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(pageOne.body.meta).toEqual({
      total: 3,
      page: 1,
      limit: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(pageOne.body.data).toHaveLength(2);
    for (const user of pageOne.body.data) {
      expect(user.role).toBe('CUSTOMER');
      expect(user).not.toHaveProperty('passwordHash');
    }

    const pageTwo = await api()
      .get('/api/v1/users?page=2&limit=2&role=CUSTOMER')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(pageTwo.body.data).toHaveLength(1);
    expect(pageTwo.body.meta).toMatchObject({
      hasNextPage: false,
      hasPreviousPage: true,
    });

    const search = await api()
      .get('/api/v1/users?search=ALICE')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(search.body.meta.total).toBe(1);
    expect(search.body.data[0].email).toBe('alice@example.com');

    const admins = await api()
      .get('/api/v1/users?role=ADMIN')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(admins.body.meta.total).toBe(1);
    expect(admins.body.data[0].email).toBe('admin@example.com');

    const inactive = await api()
      .get('/api/v1/users?isActive=false')
      .set('Authorization', adminAuth)
      .expect(200);
    expect(inactive.body.meta.total).toBe(0);

    await api()
      .get('/api/v1/users?role=SUPERADMIN')
      .set('Authorization', adminAuth)
      .expect(400);
    await api()
      .get('/api/v1/users?limit=500')
      .set('Authorization', adminAuth)
      .expect(400);
    await api()
      .get('/api/v1/users?isActive=yes')
      .set('Authorization', adminAuth)
      .expect(400);

    const forbidden = await api()
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');

    await api().get('/api/v1/users').expect(401);
  });

  it('GET /users/:id returns a single user to admins and validates the id', async () => {
    const admin = await createAdmin();
    const target = await register(
      'target@example.com',
      'StrongPass123!',
      'Target User',
    );
    const adminAuth = `Bearer ${admin.accessToken}`;

    const response = await api()
      .get(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .expect(200);
    expect(response.body).toMatchObject({
      id: target.user.id,
      email: 'target@example.com',
      role: 'CUSTOMER',
    });
    expect(response.body).not.toHaveProperty('passwordHash');

    const missing = await api()
      .get('/api/v1/users/00000000-0000-4000-8000-000000000000')
      .set('Authorization', adminAuth)
      .expect(404);
    expect(missing.body.code).toBe('USER_NOT_FOUND');

    await api()
      .get('/api/v1/users/not-a-uuid')
      .set('Authorization', adminAuth)
      .expect(400);

    await api()
      .get(`/api/v1/users/${target.user.id}`)
      .set('Authorization', `Bearer ${target.accessToken}`)
      .expect(403);
  });

  it('PATCH /users/:id lets admins update role/profile/status and revokes tokens on deactivation', async () => {
    const admin = await createAdmin();
    const target = await register(
      'target@example.com',
      'StrongPass123!',
      'Target User',
    );
    const adminAuth = `Bearer ${admin.accessToken}`;

    const updated = await api()
      .patch(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .send({
        name: 'Promoted Staff',
        phone: '+9779811111111',
        role: 'STAFF',
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      id: target.user.id,
      name: 'Promoted Staff',
      phone: '+9779811111111',
      role: 'STAFF',
      isActive: true,
    });
    expect(updated.body).not.toHaveProperty('passwordHash');

    await api()
      .patch(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .send({})
      .expect(400);

    await api()
      .patch(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .send({ phone: 'nope' })
      .expect(400);

    const deactivated = await api()
      .patch(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .send({ isActive: false })
      .expect(200);
    expect(deactivated.body.isActive).toBe(false);

    await api()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .expect(403);

    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: target.refreshToken })
      .expect(401);

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'target@example.com', password: 'StrongPass123!' })
      .expect(403);
    expect(login.body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('protects admins from self-demotion/deactivation and prevents removing the last active admin', async () => {
    const adminA = await createAdmin('admin.a@example.com');
    const adminB = await createAdmin('admin.b@example.com');

    const ownRole = await api()
      .patch(`/api/v1/users/${adminA.id}`)
      .set('Authorization', `Bearer ${adminA.accessToken}`)
      .send({ role: 'CUSTOMER' })
      .expect(400);
    expect(ownRole.body.code).toBe('SELF_ROLE_CHANGE_NOT_ALLOWED');

    const ownDeactivate = await api()
      .patch(`/api/v1/users/${adminA.id}`)
      .set('Authorization', `Bearer ${adminA.accessToken}`)
      .send({ isActive: false })
      .expect(400);
    expect(ownDeactivate.body.code).toBe('SELF_DEACTIVATION_NOT_ALLOWED');

    const ownDelete = await api()
      .delete(`/api/v1/users/${adminA.id}`)
      .set('Authorization', `Bearer ${adminA.accessToken}`)
      .expect(400);
    expect(ownDelete.body.code).toBe('SELF_DEACTIVATION_NOT_ALLOWED');

    // B demotes A; now B is the only active admin.
    await api()
      .patch(`/api/v1/users/${adminA.id}`)
      .set('Authorization', `Bearer ${adminB.accessToken}`)
      .send({ role: 'CUSTOMER' })
      .expect(200);

    // A's access token still carries role ADMIN until expiry, but the
    // service checks the database and refuses to remove the last admin.
    const lastAdmin = await api()
      .patch(`/api/v1/users/${adminB.id}`)
      .set('Authorization', `Bearer ${adminA.accessToken}`)
      .send({ role: 'CUSTOMER' })
      .expect(409);
    expect(lastAdmin.body.code).toBe('LAST_ADMIN');
  });

  it('DELETE /users/:id soft-deletes a user, revokes tokens and is idempotent', async () => {
    const admin = await createAdmin();
    const target = await register(
      'delete.me@example.com',
      'StrongPass123!',
      'Delete Me',
    );
    const adminAuth = `Bearer ${admin.accessToken}`;

    await api()
      .delete(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .expect(204);

    const fetched = await api()
      .get(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .expect(200);
    expect(fetched.body.isActive).toBe(false);

    await api()
      .delete(`/api/v1/users/${target.user.id}`)
      .set('Authorization', adminAuth)
      .expect(204);

    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: target.refreshToken })
      .expect(401);

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'delete.me@example.com', password: 'StrongPass123!' })
      .expect(403);
    expect(login.body.code).toBe('ACCOUNT_INACTIVE');

    const missing = await api()
      .delete('/api/v1/users/00000000-0000-4000-8000-000000000000')
      .set('Authorization', adminAuth)
      .expect(404);
    expect(missing.body.code).toBe('USER_NOT_FOUND');

    await api()
      .delete('/api/v1/users/not-a-uuid')
      .set('Authorization', adminAuth)
      .expect(400);
  });
});
