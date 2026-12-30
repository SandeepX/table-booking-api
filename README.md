# Mr. Incognito — Restaurant Table Booking API & Web App

A full-stack table booking system for restaurants. It supports multiple branches, online and staff bookings, deposits and payments, opening hours and holidays, notifications, waitlists, menu pre-orders, reviews, and an analytics dashboard.

## Tech Stack

**Backend**
- NestJS 12 (TypeScript, Node.js)
- PostgreSQL 18 + Prisma 7
- Redis 8 + BullMQ 6 (background email jobs)
- JWT access and refresh tokens, Argon2id password hashing
- Nodemailer (SMTP in development via Mailpit)
- eSewa ePay v2 and Khalti KPG-2 payment gateways
- AWS S3 SDK with MinIO for menu and profile image storage
- Swagger / OpenAPI at `/docs`
- Jest + Supertest for end-to-end tests

**Frontend**
- React 19 + TypeScript
- React Router 7
- Vite 8

**Infrastructure**
- Docker Compose for local development (PostgreSQL, Redis, Mailpit, MinIO, API)
- Isolated Docker Compose stack for end-to-end tests (includes MinIO)
- GitHub Actions CI (build backend and frontend, run migrations, run e2e tests)

## Features

- **Authentication & accounts**
  - Email + password registration and login
  - Google sign-in
  - Email verification and password reset emails
  - Rotating refresh tokens with reuse detection
  - Profile update, password change, user management (admin)
- **Branches (multi-branch)**
  - Each branch owns its tables, opening hours, holidays, menu, waitlist entries, and staff accounts
  - Admin can create and update branches
  - Staff accounts are assigned to one branch and cannot read or change another branch's bookings, tables, waitlist, menus, or revenue analytics
- **Opening hours & holidays**
  - Weekly opening hours per branch in Nepal time (Asia/Kathmandu, UTC+05:45)
  - Date-specific closures and special hours
  - Bookings are validated against opening hours and closures
- **Tables & availability**
  - Table management per branch (name, capacity, area, active state)
  - Public availability search by window, party size, and area
  - Automatic table assignment
  - Joined tables for large groups (up to 3 tables)
  - Database-level overlap protection for primary tables, joined tables, and concurrent requests
- **Bookings**
  - Online bookings with server-computed deposit and payment hold
  - Walk-in and phone bookings by staff
  - Cancel, reschedule, check-in, seated, complete, and no-show states
  - Staff day view with per-table timeline
  - Customers see only their own bookings; staff see only their branch; admins see all
- **Payments & refunds**
  - eSewa and Khalti payment initiation and signed callback verification
  - Deposit payment confirmation and duplicate payment protection
  - Refund eligibility on cancellation and staff refund queue
- **Notifications**
  - Asynchronous emails via BullMQ with retries and backoff
  - Booking confirmation, reminder, cancellation, and reschedule emails
  - Verification and password reset emails
  - Waitlist opening emails
- **Waitlist**
  - Join the waitlist for a branch and time window
  - When a booking is cancelled and a slot opens, one matching guest gets a 30-minute hold and an email (atomic claim prevents several guests taking the same opening)
  - Staff can update waitlist status
- **Menu & pre-ordering**
  - Per-branch menu items (category, price in paisa, availability, active state)
  - Menu item images stored in S3-compatible storage (JPEG, PNG or WebP, max 2 MB, checked by file content)
  - Customers can pre-order dishes for their booking; staff can update pre-orders
- **Profile images**
  - Each user can upload, replace and delete their own profile image (JPEG, PNG or WebP, max 2 MB)
  - Images are served from the public MinIO URL; old files are deleted on replace or delete
- **Reviews**
  - Customer review with 1–5 rating after a completed booking
  - Public review list with average rating
- **Analytics dashboard**
  - Occupancy rate (including joined tables), no-show rate, revenue, bookings, reviews, and waitlist stats per branch and date range
  - Daily breakdown series

## Project Structure

```
prisma/                 Prisma schema, migrations and seed
src/
  common/               decorators, guards, filters, utilities
  config/               environment validation
  infra/                Prisma, Redis, health modules
  modules/              auth, users, branches, tables, schedule, bookings,
                        payments, notifications, waitlist, menu, reviews, analytics
test/                   end-to-end tests (Supertest)
frontend/               React + Vite web app
.github/workflows/ci.yml
docker-compose.yml      Development stack
docker-compose.test.yml Isolated e2e test stack
```

## How to Run (Development)

### Prerequisites

- Node.js 24 (use 24.9 or newer to run Jest e2e tests)
- npm
- Docker and Docker Compose (for PostgreSQL, Redis, Mailpit, and optionally the API)
- Or run the API on the host and use the Docker services for PostgreSQL/Redis/Mailpit

### 1. Configure environment

```bash
cp .env.example .env
# Edit .env if needed. Default values work with docker compose.
```

### 2. Start infrastructure

Start PostgreSQL (host port 5433), Redis (6379), Mailpit (SMTP 1025, UI 8025), and MinIO (API 9000, console 9001):

```bash
docker compose up -d db redis mailpit minio minio-init
```

`minio-init` runs once, creates the `S3_BUCKET` bucket, and sets a public-read policy that allows `GetObject` only (no listing and no anonymous writes).

> The official `minio/minio` image is no longer published (the MinIO repository is archived), so the compose files pin the community rebuild `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` and `pgsty/mc:RELEASE.2026-12-26T00-00-00Z` for bucket setup. The API uses the standard AWS S3 SDK, so any S3-compatible store can replace MinIO by changing the `S3_*` variables.

Or start the full API stack including database migration and API:

```bash
docker compose up --build
```

### 3. Prepare database and seed

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run db:seed
```

If you run the API on the host (API in Docker already does these steps at startup):

```bash
npm run start:dev
```

### 4. Start the frontend

```bash
cd frontend
npm install
npm run dev
```

### 5. Open the project

- Web app: http://localhost:5173
- API: http://localhost:3000/api/v1
- Swagger docs: http://localhost:3000/docs
- Mailpit inbox: http://localhost:8025

### Seeded accounts

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@tablebooking.local` | `Admin@12345` |
| Staff (Main Branch) | `staff@tablebooking.local` | `Staff@12345` |
| Customer | `customer@tablebooking.local` | `Customer@12345` |

### Khalti test details

Use these details in the Khalti sandbox checkout:

| Field | Value |
| --- | --- |
| Khalti ID | `9800000005` |
| MPIN | `1111` |
| OTP | `987654` |

## Environment Variables

See `.env.example` for all variables. Important ones:

- `DATABASE_URL` — PostgreSQL connection string
- `JWT_ACCESS_SECRET` — at least 32 characters
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`
- `MAIL_TRANSPORT` (`smtp` or `json`), `MAIL_HOST`, `MAIL_PORT`
- `DEPOSIT_PER_SEAT_PAISA`, `BOOKING_HOLD_MINUTES`, `MAX_BOOKING_DURATION_MINUTES`, `MAX_ADVANCE_BOOKING_DAYS`
- `ESEWA_*`, `KHALTI_*` payment gateway settings
- `S3_ENDPOINT` (internal API URL), `S3_PUBLIC_URL` (browser-facing URL), `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION`, `S3_FORCE_PATH_STYLE` for image storage

Prices are stored in paisa (NPR 1 = 100 paisa).

## API Overview

Base path: `/api/v1`. Protected endpoints use `Authorization: Bearer <accessToken>`.

- `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `GET /users/me`, `PATCH /users/me`
- `GET /branches`, `POST /branches`, `PATCH /branches/:id`
- `GET /schedule?branchId=`, `PUT /schedule/hours`, `POST /schedule/holidays`
- `GET /tables`, `GET /tables/availability`, `POST/PATCH/DELETE /tables`
- `POST /bookings`, `POST /bookings/manual`, `GET /bookings`, `GET /bookings/day`, `GET /bookings/:id`
- `POST /bookings/:id/cancel`, `PATCH /bookings/:id/reschedule`, `PATCH /bookings/:id/status`, `PATCH /bookings/:id/arrival`
- `PUT /bookings/:id/items` (menu pre-order), `POST /bookings/:id/review`
- `POST /bookings/:bookingId/payments`, `GET /payments/:id`
- `GET /refunds`, `POST /refunds/:paymentId/complete`
- `GET /menu`, `POST /menu`, `PATCH /menu/:id`, `DELETE /menu/:id`
- `POST /menu/:id/image`, `PUT /menu/:id/image`, `DELETE /menu/:id/image` (admin)
- `POST /users/me/image`, `PUT /users/me/image`, `DELETE /users/me/image` (own profile)
- `POST /waitlist`, `GET /waitlist`, `POST /waitlist/:id/cancel`, `PATCH /waitlist/:id/status`
- `GET /reviews`
- `GET /analytics/summary?from=&to=&branchId=`

## Roles and Branch Isolation

- **CUSTOMER**: manages own bookings, pre-orders, reviews, payments, and waitlist entries.
- **STAFF**: belongs to one branch. Can view tables and schedules, manage bookings and waitlist for that branch, and view that branch's analytics and menu. Requests for another branch are rejected (`403 BRANCH_FORBIDDEN`), and other-branch booking/waitlist ids return `404`.
- **ADMIN**: can access all branches, manage branches, tables, menus, schedules, users, and staff branch assignment (`PATCH /users/:id` with `branchId`).

## Running Tests

### End-to-end tests with Docker (recommended)

```bash
docker compose -f docker-compose.test.yml up --build --abort-on-container-exit --exit-code-from e2e e2e
docker compose -f docker-compose.test.yml down -v
```

### End-to-end tests on the host

Requires Node.js 24.9+, PostgreSQL `booking_test` database, Redis, and MinIO (with the `S3_BUCKET` bucket created and its public-read policy applied). Create `.env.test` (see `test/setup-env.ts` and `.env.test` pattern) or export the same variables, then:

```bash
npx prisma generate
DATABASE_URL="postgresql://booking:booking_dev_password@localhost:5433/booking_test?schema=public" npx prisma migrate deploy
npm run test:e2e
```

The e2e suite covers auth, users, tables, bookings, payments, refunds, notifications, branch isolation, joined-table overlap protection, waitlist single-hold races, and menu/profile image uploads, permissions, invalid files, replace and delete.

### Build checks

```bash
npm run build
cd frontend && npm run build
```

## CI

`.github/workflows/ci.yml` runs on pushes and pull requests. It starts PostgreSQL and Redis service containers, installs backend and frontend dependencies, generates the Prisma client, applies migrations to the test database, builds both apps, and runs the full end-to-end test suite.

## Useful Commands

| Command | Description |
| --- | --- |
| `npm run start:dev` | Start API in watch mode |
| `npm run build` | Build backend |
| `npm run db:seed` | Seed demo users, branch, tables, and menu |
| `npx prisma migrate deploy` | Apply database migrations |
| `npx prisma generate` | Generate Prisma client |
| `npm run test:e2e` | Run end-to-end tests |
| `cd frontend && npm run dev` | Start frontend dev server |
| `cd frontend && npm run build` | Build frontend |
| `docker compose up --build` | Run full development stack |
| `docker compose -f docker-compose.test.yml up ... e2e` | Run isolated e2e test stack |
