import { INestApplication, UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import argon2 from 'argon2';
import { Role } from '../src/generated/prisma/client';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { GoogleOAuthService } from '../src/modules/auth/google-oauth.service';
import { createTestApp, resetDatabase } from './helpers/test-app';

const registerPayload = (overrides: Record<string, unknown> = {}) => ({
  email: 'customer@example.com',
  password: 'StrongPass123!',
  name: 'Test Customer',
  ...overrides,
});

describe('Auth (e2e)', () => {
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

  it('POST /auth/register creates a customer, hashes the password and returns a token pair', async () => {
    const response = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);

    expect(response.body.user).toMatchObject({
      email: 'customer@example.com',
      name: 'Test Customer',
      role: 'CUSTOMER',
      isActive: true,
    });
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(response.body).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 900,
    });
    expect(typeof response.body.accessToken).toBe('string');
    expect(response.body.refreshToken).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(
      new Date(response.body.refreshTokenExpiresAt).getTime(),
    ).toBeGreaterThan(Date.now());

    const stored = await prisma.user.findUnique({
      where: { email: 'customer@example.com' },
    });
    expect(stored?.passwordHash).not.toBe('StrongPass123!');
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    await expect(
      argon2.verify(stored!.passwordHash!, 'StrongPass123!'),
    ).resolves.toBe(true);

    const storedRefresh = await prisma.refreshToken.findFirst({
      where: { userId: stored!.id },
    });
    expect(storedRefresh?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedRefresh?.tokenHash).not.toBe(response.body.refreshToken);

    const me = await api()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${response.body.accessToken}`)
      .expect(200);
    expect(me.body).toMatchObject({
      id: stored!.id,
      email: 'customer@example.com',
      name: 'Test Customer',
      role: 'CUSTOMER',
    });
    expect(me.body).not.toHaveProperty('passwordHash');
  });

  it('validates the registration body and rejects unknown fields', async () => {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({
        email: 'not-an-email',
        password: 'short',
        name: 'A',
        extra: 'not-allowed',
      })
      .expect(400);

    expect(response.body.statusCode).toBe(400);
    expect(Array.isArray(response.body.message)).toBe(true);
    expect(response.body.path).toBe('/api/v1/auth/register');
    expect(response.body.message.join(' ')).toMatch(/property extra/i);
  });

  it('rejects duplicate emails (case-insensitive) with 409 EMAIL_TAKEN', async () => {
    await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);

    const duplicate = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload({ email: 'CUSTOMER@example.com' }))
      .expect(409);

    expect(duplicate.body).toMatchObject({
      statusCode: 409,
      code: 'EMAIL_TAKEN',
      message: 'Email is already registered',
    });
  });

  it('POST /auth/login returns tokens for valid credentials and 401 for invalid ones', async () => {
    await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: ' CUSTOMER@example.com ', password: 'StrongPass123!' })
      .expect(200);
    expect(login.body.user.email).toBe('customer@example.com');
    expect(login.body.accessToken).toBeTruthy();

    const wrongPassword = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'customer@example.com', password: 'WrongPass123!' })
      .expect(401);
    expect(wrongPassword.body).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });

    const unknown = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'StrongPass123!' })
      .expect(401);
    expect(unknown.body).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
  });

  it('protects GET /auth/me with bearer authentication', async () => {
    const missing = await api().get('/api/v1/auth/me').expect(401);
    expect(missing.body.code).toBe('MISSING_TOKEN');

    const invalid = await api()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer not-a-jwt')
      .expect(401);
    expect(invalid.body.code).toBe('INVALID_TOKEN');
  });

  it('rotates refresh tokens and revokes the family when a used token is replayed', async () => {
    const registered = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);
    const firstRefresh = registered.body.refreshToken;

    const rotated = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(200);
    expect(rotated.body.refreshToken).not.toBe(firstRefresh);
    expect(rotated.body.accessToken).toBeTruthy();
    await api()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
      .expect(200);

    const reuse = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(401);
    expect(reuse.body.code).toBe('REFRESH_TOKEN_REUSED');

    // Family-wide revocation: even the newest token is now rejected.
    const revokedNewer = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken })
      .expect(401);
    expect(revokedNewer.body.code).toBe('REFRESH_TOKEN_REUSED');
  });

  it('POST /auth/logout revokes the refresh-token family and is idempotent', async () => {
    const registered = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);

    const logout = await api()
      .post('/api/v1/auth/logout')
      .send({ refreshToken: registered.body.refreshToken })
      .expect(204);
    expect(logout.text).toBe('');

    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: registered.body.refreshToken })
      .expect(401);

    await api()
      .post('/api/v1/auth/logout')
      .send({ refreshToken: 'unknown-token-value-that-does-not-exist' })
      .expect(204);
  });

  it('blocks login, refresh and profile access for deactivated accounts', async () => {
    const registered = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload())
      .expect(201);

    await prisma.user.update({
      where: { email: 'customer@example.com' },
      data: { isActive: false },
    });

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'customer@example.com', password: 'StrongPass123!' })
      .expect(403);
    expect(login.body.code).toBe('ACCOUNT_INACTIVE');

    const refresh = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: registered.body.refreshToken })
      .expect(403);
    expect(refresh.body.code).toBe('ACCOUNT_INACTIVE');

    const me = await api()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${registered.body.accessToken}`)
      .expect(403);
    expect(me.body.code).toBe('ACCOUNT_INACTIVE');
  });
});

describe('Google login (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const verifyIdToken = jest.fn();

  const api = () => request(app.getHttpServer());
  const googleProfile = {
    googleId: 'google-sub-123',
    email: 'google.user@example.com',
    name: 'Google User',
  };

  beforeAll(async () => {
    app = await createTestApp((builder) =>
      builder
        .overrideProvider(GoogleOAuthService)
        .useValue({ verifyIdToken }),
    );
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    verifyIdToken.mockReset();
    await resetDatabase(app);
  });

  it('creates a user on first login and reuses the same user on subsequent logins', async () => {
    verifyIdToken.mockResolvedValue(googleProfile);

    const first = await api()
      .post('/api/v1/auth/google')
      .send({ idToken: 'x'.repeat(30) })
      .expect(200);

    expect(first.body.user).toMatchObject({
      email: 'google.user@example.com',
      name: 'Google User',
      role: Role.CUSTOMER,
    });
    expect(first.body.accessToken).toBeTruthy();

    const second = await api()
      .post('/api/v1/auth/google')
      .send({ idToken: 'y'.repeat(30) })
      .expect(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(await prisma.user.count()).toBe(1);
  });

  it('links Google to an existing email/password account', async () => {
    const registered = await api()
      .post('/api/v1/auth/register')
      .send(registerPayload({ email: 'google.user@example.com' }))
      .expect(201);

    verifyIdToken.mockResolvedValue(googleProfile);

    const googleLogin = await api()
      .post('/api/v1/auth/google')
      .send({ idToken: 'z'.repeat(30) })
      .expect(200);

    expect(googleLogin.body.user.id).toBe(registered.body.user.id);
    const stored = await prisma.user.findUnique({
      where: { email: 'google.user@example.com' },
    });
    expect(stored?.googleId).toBe('google-sub-123');
    expect(stored?.passwordHash).toBeTruthy();
  });

  it('returns 401 when the Google token is invalid', async () => {
    verifyIdToken.mockRejectedValue(
      new UnauthorizedException('Invalid Google ID token', {
        errorCode: 'INVALID_GOOGLE_TOKEN',
      }),
    );

    const response = await api()
      .post('/api/v1/auth/google')
      .send({ idToken: 'x'.repeat(30) })
      .expect(401);
    expect(response.body.code).toBe('INVALID_GOOGLE_TOKEN');
  });
});

describe('Auth rate limiting (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 429 after too many login attempts from the same client', async () => {
    const server = app.getHttpServer();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(server).post('/api/v1/auth/login').send({}).expect(400);
    }
    const blocked = await request(server)
      .post('/api/v1/auth/login')
      .send({})
      .expect(429);
    expect(blocked.body.statusCode).toBe(429);
  });
});
