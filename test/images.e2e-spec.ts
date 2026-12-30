import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import request from 'supertest';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { Role } from '../src/generated/prisma/client';
import {
  createTestApp,
  DEFAULT_BRANCH_ID,
  resetDatabase,
} from './helpers/test-app';

const jpegBytes = () =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(64, 1)]);
const pngBytes = () =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, 2),
  ]);
const webpBytes = () =>
  Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([0x24, 0, 0, 0]),
    Buffer.from('WEBP'),
    Buffer.from('VP8 '),
    Buffer.alloc(32, 3),
  ]);

describe('Menu and profile images (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let s3: S3Client;

  const bucket = process.env.S3_BUCKET ?? 'menu-images';
  const endpoint = (process.env.S3_ENDPOINT ?? 'http://localhost:9000').replace(/\/+$/, '');
  const publicUrl = (process.env.S3_PUBLIC_URL ?? 'http://localhost:9000').replace(/\/+$/, '');

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);
    s3 = new S3Client({
      endpoint,
      region: process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY ?? '',
        secretAccessKey: process.env.S3_SECRET_KEY ?? '',
      },
    });
  });

  afterAll(async () => {
    s3.destroy();
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    await clearBucket();
  });

  async function clearBucket(): Promise<void> {
    let continuationToken: string | undefined;
    do {
      const listed = await s3.send(
        new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: continuationToken }),
      );
      if (listed.Contents && listed.Contents.length > 0) {
        await s3.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: listed.Contents.map((object) => ({ Key: object.Key as string })),
            },
          }),
        );
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
  }

  async function register(email: string, name = 'Test User') {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function registerWithRole(role: Role, email: string) {
    const user = await register(email);
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role, branchId: role === Role.STAFF ? DEFAULT_BRANCH_ID : null },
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
    return { id: updated.id, auth: `Bearer ${token}` };
  }

  async function createMenuItem(name = 'Chicken Momo') {
    return prisma.menuItem.create({
      data: { branchId: DEFAULT_BRANCH_ID, name, pricePaisa: 30000 },
    });
  }

  function uploadImage(
    method: 'post' | 'put',
    path: string,
    auth: string | null,
    bytes: Buffer,
    filename = 'photo.jpg',
    contentType = 'image/jpeg',
  ) {
    const req = method === 'post' ? api().post(path) : api().put(path);
    if (auth) req.set('Authorization', auth);
    return req.attach('image', bytes, { filename, contentType });
  }

  function objectUrl(key: string): string {
    return `${endpoint}/${bucket}/${key}`;
  }

  it('enforces the same roles as menu editing and blocks anonymous writes/listing', async () => {
    const item = await createMenuItem();
    const customer = await register('customer@example.com');
    const staff = await registerWithRole(Role.STAFF, 'staff@example.com');
    const admin = await registerWithRole(Role.ADMIN, 'admin@example.com');
    const path = `/api/v1/menu/${item.id}/image`;

    await uploadImage('post', path, null, jpegBytes()).expect(401);
    await uploadImage('post', path, customer.auth, jpegBytes()).expect(403);
    const staffUpload = await uploadImage('post', path, staff.auth, jpegBytes()).expect(403);
    expect(staffUpload.body.code).toBe('FORBIDDEN');

    const uploaded = await uploadImage('post', path, admin.auth, jpegBytes()).expect(201);
    expect(uploaded.body.imageKey).toMatch(/^menu-items\/[0-9a-f-]{36}\.jpg$/);
    expect(uploaded.body.imageUrl).toBe(
      `${publicUrl}/${bucket}/${uploaded.body.imageKey}`,
    );
    expect(uploaded.body.imageKey).not.toContain('photo.jpg');

    const stored = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(stored.imageKey).toBe(uploaded.body.imageKey);

    // Public read works, but anonymous listing and writes do not.
    const publicGet = await fetch(objectUrl(uploaded.body.imageKey));
    expect(publicGet.status).toBe(200);
    expect(publicGet.headers.get('content-type')).toContain('image/jpeg');

    const publicList = await fetch(`${endpoint}/${bucket}?list-type=2`);
    expect(publicList.status).toBe(403);

    const publicPut = await fetch(objectUrl(uploaded.body.imageKey), {
      method: 'PUT',
      body: 'not allowed',
    });
    expect(publicPut.status).toBe(403);

    await uploadImage('post', path, customer.auth, jpegBytes()).expect(403);
    await api()
      .delete(path)
      .set('Authorization', staff.auth)
      .expect(403);
    await api()
      .delete(path)
      .set('Authorization', admin.auth)
      .expect(204);
  });

  it('accepts only JPEG, PNG and WebP by content and rejects files over 2 MB', async () => {
    const item = await createMenuItem();
    const admin = await registerWithRole(Role.ADMIN, 'admin@example.com');
    const path = `/api/v1/menu/${item.id}/image`;

    const textAsJpg = await uploadImage(
      'post',
      path,
      admin.auth,
      Buffer.from('plain text, not an image'),
      'photo.jpg',
      'image/jpeg',
    ).expect(400);
    expect(textAsJpg.body.code).toBe('INVALID_IMAGE_TYPE');

    const gif = await uploadImage(
      'post',
      path,
      admin.auth,
      Buffer.from('GIF89a fake gif bytes'),
      'anim.gif',
      'image/gif',
    ).expect(400);
    expect(gif.body.code).toBe('INVALID_IMAGE_TYPE');

    const svg = await uploadImage(
      'post',
      path,
      admin.auth,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      'vector.svg',
      'image/svg+xml',
    ).expect(400);
    expect(svg.body.code).toBe('INVALID_IMAGE_TYPE');

    await api()
      .post(path)
      .set('Authorization', admin.auth)
      .expect(400);

    const tooLarge = await uploadImage(
      'post',
      path,
      admin.auth,
      Buffer.concat([jpegBytes(), Buffer.alloc(2 * 1024 * 1024)]),
    ).expect(413);
    expect(tooLarge.body.code).toBe('IMAGE_TOO_LARGE');

    const storedBefore = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(storedBefore.imageKey).toBeNull();

    // PNG bytes named .jpg are accepted and stored with a .png extension.
    const png = await uploadImage(
      'post',
      path,
      admin.auth,
      pngBytes(),
      'actually-a-jpeg.jpg',
      'image/jpeg',
    ).expect(201);
    expect(png.body.imageKey).toMatch(/^menu-items\/[0-9a-f-]{36}\.png$/);

    const second = await createMenuItem('Chicken Chowmein');
    const webp = await uploadImage(
      'post',
      `/api/v1/menu/${second.id}/image`,
      admin.auth,
      webpBytes(),
      'dish.bin',
      'application/octet-stream',
    ).expect(201);
    expect(webp.body.imageKey).toMatch(/^menu-items\/[0-9a-f-]{36}\.webp$/);
  });

  it('replaces an image, deletes the old object, and cleans up on image/item delete', async () => {
    const item = await createMenuItem();
    const admin = await registerWithRole(Role.ADMIN, 'admin@example.com');
    const path = `/api/v1/menu/${item.id}/image`;

    const first = await uploadImage('post', path, admin.auth, jpegBytes()).expect(201);
    const firstKey = first.body.imageKey as string;

    // A second upload without replace is a conflict and keeps the old image.
    const conflict = await uploadImage('post', path, admin.auth, pngBytes()).expect(409);
    expect(conflict.body.code).toBe('IMAGE_ALREADY_EXISTS');
    expect((await fetch(objectUrl(firstKey))).status).toBe(200);

    const replaced = await uploadImage(
      'put',
      path,
      admin.auth,
      pngBytes(),
      'new.png',
      'image/png',
    ).expect(200);
    const secondKey = replaced.body.imageKey as string;
    expect(secondKey).not.toBe(firstKey);
    expect(secondKey).toMatch(/^menu-items\/[0-9a-f-]{36}\.png$/);
    expect((await fetch(objectUrl(firstKey))).status).toBe(404);
    expect((await fetch(objectUrl(secondKey))).status).toBe(200);

    const stored = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(stored.imageKey).toBe(secondKey);

    await api()
      .delete(path)
      .set('Authorization', admin.auth)
      .expect(204);
    expect((await fetch(objectUrl(secondKey))).status).toBe(404);
    const afterDelete = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(afterDelete.imageKey).toBeNull();
    expect(afterDelete.imageUrl).toBeUndefined();

    const missingImage = await api()
      .delete(path)
      .set('Authorization', admin.auth)
      .expect(404);
    expect(missingImage.body.code).toBe('IMAGE_NOT_FOUND');

    // Deleting the menu item removes its image object too.
    const third = await uploadImage('post', path, admin.auth, webpBytes()).expect(201);
    const thirdKey = third.body.imageKey as string;
    await api()
      .delete(`/api/v1/menu/${item.id}`)
      .set('Authorization', admin.auth)
      .expect(204);
    expect((await fetch(objectUrl(thirdKey))).status).toBe(404);
    const retired = await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(retired.isActive).toBe(false);
    expect(retired.imageKey).toBeNull();

    await api()
      .post('/api/v1/menu/00000000-0000-4000-8000-000000000000/image')
      .set('Authorization', admin.auth)
      .attach('image', jpegBytes(), { filename: 'photo.jpg', contentType: 'image/jpeg' })
      .expect(404);
  });

  it('lets a signed-in user upload, replace and delete their own profile image', async () => {
    const user = await register('user@example.com');

    await uploadImage('post', '/api/v1/users/me/image', null, jpegBytes()).expect(401);
    const invalid = await uploadImage(
      'post',
      '/api/v1/users/me/image',
      user.auth,
      Buffer.from('nope'),
    ).expect(400);
    expect(invalid.body.code).toBe('INVALID_IMAGE_TYPE');

    const uploaded = await uploadImage(
      'post',
      '/api/v1/users/me/image',
      user.auth,
      jpegBytes(),
    ).expect(200);
    const firstKey = uploaded.body.imageKey as string;
    expect(firstKey).toMatch(/^users\/[0-9a-f-]{36}\.jpg$/);
    expect(uploaded.body.imageUrl).toBe(`${publicUrl}/${bucket}/${firstKey}`);

    const me = await api()
      .get('/api/v1/users/me')
      .set('Authorization', user.auth)
      .expect(200);
    expect(me.body.imageKey).toBe(firstKey);
    expect(me.body.imageUrl).toBe(uploaded.body.imageUrl);

    await uploadImage('post', '/api/v1/users/me/image', user.auth, pngBytes()).expect(409);

    const replaced = await uploadImage(
      'put',
      '/api/v1/users/me/image',
      user.auth,
      pngBytes(),
      'avatar.png',
      'image/png',
    ).expect(200);
    const secondKey = replaced.body.imageKey as string;
    expect(secondKey).not.toBe(firstKey);
    expect((await fetch(objectUrl(firstKey))).status).toBe(404);
    expect((await fetch(objectUrl(secondKey))).status).toBe(200);

    await api()
      .delete('/api/v1/users/me/image')
      .set('Authorization', user.auth)
      .expect(204);
    expect((await fetch(objectUrl(secondKey))).status).toBe(404);

    const afterDelete = await api()
      .get('/api/v1/users/me')
      .set('Authorization', user.auth)
      .expect(200);
    expect(afterDelete.body.imageKey).toBeNull();
    expect(afterDelete.body.imageUrl).toBeNull();

    const missing = await api()
      .delete('/api/v1/users/me/image')
      .set('Authorization', user.auth)
      .expect(404);
    expect(missing.body.code).toBe('IMAGE_NOT_FOUND');
  });
});
