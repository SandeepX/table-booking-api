import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/infra/prisma/prisma.service';

export const DEFAULT_BRANCH_ID = '00000000-0000-4000-8000-000000000001';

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

/**
 * Truncates all application tables between tests and recreates the default
 * branch with all-week opening hours (00:00-24:00 NPT) so booking tests do
 * not depend on the wall clock.
 */
export async function resetDatabase(app: INestApplication): Promise<void> {
  const prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "AuditLog", "Payment", "BookingItem", "BookingTable", "Review", "WaitlistEntry", "SpecialEventMenuItem", "SpecialEvent", "PromoCode", "MenuItem", "Booking", "Table", "RefreshToken", "AuthToken", "User", "Holiday", "OpeningHour", "Branch" RESTART IDENTITY CASCADE',
  );
  await prisma.branch.create({
    data: {
      id: DEFAULT_BRANCH_ID,
      name: 'Main Branch',
      address: 'Kathmandu',
      isActive: true,
    },
  });
  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
    await prisma.openingHour.create({
      data: {
        branchId: DEFAULT_BRANCH_ID,
        dayOfWeek,
        openMinute: 0,
        closeMinute: 1440,
        isClosed: false,
      },
    });
  }
}
