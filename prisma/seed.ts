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

async function seedUsers(branchId: string): Promise<void> {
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
        branchId: user.role === Role.STAFF ? branchId : null,
      },
      update: {
        passwordHash,
        name: user.name,
        phone: user.phone,
        role: user.role,
        branchId: user.role === Role.STAFF ? branchId : null,
        isActive: true,
      },
    });
    console.log(`seeded ${user.role.toLowerCase()}: ${email}`);
  }
}

async function seedBranches(): Promise<string> {
  const main = await prisma.branch.upsert({
    where: { name: 'Main Branch' },
    create: {
      name: 'Main Branch',
      address: 'Kathmandu',
      isActive: true,
    },
    update: { isActive: true },
  });
  console.log(`seeded branch: ${main.name} (${main.id})`);
  return main.id;
}

async function seedTables(branchId: string): Promise<void> {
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
      where: { branchId_name: { branchId, name: table.name } },
      create: { ...table, branchId },
      update: { capacity: table.capacity, area: table.area, isActive: true },
    });
  }
  console.log(`seeded ${tables.length} tables`);
}

async function seedMenu(branchId: string): Promise<void> {
  const items = [
    { name: 'Chicken Momo', category: 'Starters', pricePaisa: 35000 },
    { name: 'Veg Momo', category: 'Starters', pricePaisa: 28000 },
    { name: 'Dal Bhat Thali', category: 'Mains', pricePaisa: 55000 },
    { name: 'Chicken Sekuwa', category: 'Mains', pricePaisa: 75000 },
    { name: 'Paneer Tikka', category: 'Mains', pricePaisa: 62000 },
    { name: 'Gulab Jamun', category: 'Desserts', pricePaisa: 18000 },
    { name: 'Masala Tea', category: 'Drinks', pricePaisa: 8000 },
    { name: 'Sweet Lassi', category: 'Drinks', pricePaisa: 15000 },
  ];

  for (const item of items) {
    const existing = await prisma.menuItem.findFirst({
      where: { branchId, name: item.name },
    });
    if (existing) {
      await prisma.menuItem.update({
        where: { id: existing.id },
        data: { ...item, isAvailable: true, isActive: true },
      });
    } else {
      await prisma.menuItem.create({ data: { ...item, branchId } });
    }
  }
  console.log(`seeded ${items.length} menu items`);
}

async function main(): Promise<void> {
  const branchId = await seedBranches();
  await seedUsers(branchId);
  await seedTables(branchId);
  await seedMenu(branchId);
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
