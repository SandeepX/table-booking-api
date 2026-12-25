import 'dotenv/config';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Role } from '../src/generated/prisma/client';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required to run the seed script');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

interface SeedUser {
  email: string;
  password: string;
  name: string;
  phone: string;
  role: Role;
}

async function seedUsers(): Promise<void> {
  const users: SeedUser[] = [
    {
      email: process.env.SEED_ADMIN_EMAIL ?? 'admin@tablebooking.local',
      password: process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345',
      name: 'Restaurant Admin',
      phone: '+9779800000001',
      role: Role.ADMIN,
    },
    {
      email: process.env.SEED_STAFF_EMAIL ?? 'staff@tablebooking.local',
      password: process.env.SEED_STAFF_PASSWORD ?? 'Staff@12345',
      name: 'Front of House Staff',
      phone: '+9779800000002',
      role: Role.STAFF,
    },
    {
      email: process.env.SEED_CUSTOMER_EMAIL ?? 'customer@tablebooking.local',
      password: process.env.SEED_CUSTOMER_PASSWORD ?? 'Customer@12345',
      name: 'Demo Customer',
      phone: '+9779800000003',
      role: Role.CUSTOMER,
    },
  ];

  for (const user of users) {
    const email = user.email.trim().toLowerCase();
    const passwordHash = await argon2.hash(user.password);
    await prisma.user.upsert({
      where: { email },
      create: {
        email,
        passwordHash,
        name: user.name,
        phone: user.phone,
        role: user.role,
      },
      update: {
        passwordHash,
        name: user.name,
        phone: user.phone,
        role: user.role,
        isActive: true,
      },
    });
    console.log(`seeded ${user.role.toLowerCase()}: ${email}`);
  }
}

async function seedTables(): Promise<void> {
  const tables = [
    { name: 'T1', capacity: 2, area: 'Indoor' },
    { name: 'T2', capacity: 2, area: 'Indoor' },
    { name: 'T3', capacity: 4, area: 'Indoor' },
    { name: 'T4', capacity: 4, area: 'Window' },
    { name: 'T5', capacity: 6, area: 'Indoor' },
    { name: 'T6', capacity: 8, area: 'Terrace' },
    { name: 'T7', capacity: 4, area: 'Terrace' },
  ];

  for (const table of tables) {
    await prisma.table.upsert({
      where: { name: table.name },
      create: table,
      update: { capacity: table.capacity, area: table.area, isActive: true },
    });
  }
  console.log(`seeded ${tables.length} tables`);
}

async function main(): Promise<void> {
  await seedUsers();
  await seedTables();
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
