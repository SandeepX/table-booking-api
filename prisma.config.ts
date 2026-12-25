import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7: the datasource URL lives here, not in schema.prisma.
// The fallback lets `prisma generate` run without a database (e.g. in Docker build);
// migrate/db commands still require a real DATABASE_URL in the environment.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
