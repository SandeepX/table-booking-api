import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/infra/prisma/prisma.service';

export type TestAppCustomizer = (
  builder: TestingModuleBuilder,
) => TestingModuleBuilder;

/**
 * Boots the real AppModule against the test database. Refuses to run against
 * anything that is not clearly a test environment.
 */
export async function createTestApp(
  customize?: TestAppCustomizer,
): Promise<INestApplication> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('E2E tests must run with NODE_ENV=test');
  }
  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (!/\/[^/?]*_test(\?|$)/.test(databaseUrl)) {
    throw new Error(
      'E2E tests must run against a dedicated database whose name ends with "_test"',
    );
  }

  let builder = Test.createTestingModule({
    imports: [AppModule],
  });
  if (customize) {
    builder = customize(builder);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

/** Truncates all application tables between tests (keeps schema and migrations). */
export async function resetDatabase(app: INestApplication): Promise<void> {
  const prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Payment", "Booking", "Table", "RefreshToken", "User" RESTART IDENTITY CASCADE',
  );
}
