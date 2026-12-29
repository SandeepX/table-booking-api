import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  Role,
} from '../src/generated/prisma/client';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { MailService } from '../src/modules/notifications/mail.service';
import {
  PaymentGatewayClient,
  PaymentGatewayError,
} from '../src/modules/payments/payment-gateway.client';
import { esewaHmac } from '../src/modules/payments/payment-signature.util';
import {
  createTestApp,
  DEFAULT_BRANCH_ID,
  resetDatabase,
} from './helpers/test-app';

const HOUR = 60 * 60 * 1000;

const ESEWA_PRODUCT_CODE = process.env.ESEWA_PRODUCT_CODE ?? 'EPAYTEST';
const ESEWA_SECRET_KEY = process.env.ESEWA_SECRET_KEY ?? '8gBm/:&EnhH.1/q';
const ESEWA_FORM_URL =
  process.env.ESEWA_FORM_URL ??
  'https://rc-epay.esewa.com.np/api/epay/main/v2/form';
const API_PUBLIC_URL = process.env.API_PUBLIC_URL ?? 'http://localhost:3000';
const API_PREFIX = process.env.API_PREFIX ?? 'api/v1';
const SUCCESS_REDIRECT =
  process.env.PAYMENT_SUCCESS_REDIRECT_URL ??
  'http://localhost:3000/payment/success';
const FAILURE_REDIRECT =
  process.env.PAYMENT_FAILURE_REDIRECT_URL ??
  'http://localhost:3000/payment/failure';

async function waitFor<T>(
  check: () => T | undefined | Promise<T | undefined>,
  timeoutMs = 8_000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseRedirect(location: string): URL {
  return new URL(location, 'http://localhost');
}

function isSuccessRedirect(url: URL): boolean {
  const status = url.searchParams.get('status');
  if (status) return status === 'success';
  const expected = new URL(SUCCESS_REDIRECT);
  return url.origin + url.pathname === expected.origin + expected.pathname;
}

function expectSuccessRedirect(location: string): URL {
  const url = parseRedirect(location);
  const expected = new URL(SUCCESS_REDIRECT);
  expect(url.origin + url.pathname).toBe(expected.origin + expected.pathname);
  for (const [key, value] of expected.searchParams) {
    expect(url.searchParams.get(key)).toBe(value);
  }
  return url;
}

function buildEsewaPayload(
  overrides: Record<string, unknown> = {},
  secret = ESEWA_SECRET_KEY,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    transaction_code: 'TX-123',
    status: 'COMPLETE',
    total_amount: '1000.0',
    transaction_uuid: '',
    product_code: ESEWA_PRODUCT_CODE,
    signed_field_names:
      'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names',
    ...overrides,
  };
  const message = String(payload.signed_field_names)
    .split(',')
    .map((field) => `${field}=${String(payload[field] ?? '')}`)
    .join(',');
  payload.signature = esewaHmac(message, secret);
  return payload;
}

function encodeEsewaData(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

describe('Payments & Notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let mailService: MailService;

  const gateway = {
    getEsewaFormConfig: jest.fn(() => ({
      formUrl: ESEWA_FORM_URL,
      productCode: ESEWA_PRODUCT_CODE,
      secretKey: ESEWA_SECRET_KEY,
    })),
    esewaCheckStatus: jest.fn(),
    khaltiInitiate: jest.fn(),
    khaltiLookup: jest.fn(),
  };

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp((builder) =>
      builder
        .overrideProvider(PaymentGatewayClient)
        .useValue(gateway),
    );
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);
    mailService = app.get(MailService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    gateway.esewaCheckStatus.mockReset();
    gateway.esewaCheckStatus.mockImplementation(
      async ({ transactionUuid, amountPaisa }: {
        transactionUuid: string;
        amountPaisa: number;
      }) => ({
        status: 'PENDING',
        refId: null,
        transactionUuid,
        totalAmountPaisa: amountPaisa,
        raw: { status: 'PENDING' },
      }),
    );
    gateway.khaltiInitiate.mockReset();
    gateway.khaltiLookup.mockReset();
    mailService.sentMessages.length = 0;
  });

  async function register(
    email = 'customer@example.com',
    name = 'Test Customer',
  ) {
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    return {
      id: response.body.user.id as string,
      email: email.toLowerCase(),
      name,
      auth: `Bearer ${response.body.accessToken as string}`,
    };
  }

  async function registerStaff(email = 'staff@example.com') {
    const user = await register(email, 'Staff User');
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: Role.STAFF, branchId: DEFAULT_BRANCH_ID },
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
    return { ...user, auth: `Bearer ${token}` };
  }

  async function makeTable(name = 'T1', capacity = 4) {
    return prisma.table.create({
      data: { name, capacity, area: 'Window', isActive: true },
    });
  }

  async function createBooking(
    auth: string,
    tableId: string,
    offsetHours = 24,
    partySize = 2,
  ) {
    // Anchor at 10:00 Nepal time a few days ahead so offsets 24/28/32/36h
    // stay inside one operating day whatever the wall clock says.
    const NPT_OFFSET = 345 * 60 * 1000;
    const nptNow = new Date(Date.now() + NPT_OFFSET);
    const utcMidnight = Date.UTC(
      nptNow.getUTCFullYear(),
      nptNow.getUTCMonth(),
      nptNow.getUTCDate() + 5,
    );
    const base = new Date(utcMidnight - NPT_OFFSET + 10 * HOUR);
    const startsAt = new Date(base.getTime() + offsetHours * HOUR);
    const endsAt = new Date(startsAt.getTime() + 2 * HOUR);
    const response = await api()
      .post('/api/v1/bookings')
      .set('Authorization', auth)
      .send({
        tableId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize,
      })
      .expect(201);
    return response.body as { id: string; depositAmountPaisa: number };
  }

  async function initiateEsewa(
    auth: string,
    bookingId: string,
  ): Promise<{ id: string; nextAction: { fields: Record<string, string> } }> {
    const response = await api()
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', auth)
      .send({ provider: 'ESEWA' })
      .expect(201);
    return response.body;
  }

  async function waitForBookingEmail(bookingId: string) {
    return waitFor(() =>
      mailService.sentMessages.find((mail) =>
        mail.text.includes(bookingId),
      ),
    );
  }

  it('eSewa: initiates signed checkout, verifies signed callback, confirms booking, cancels sibling payments and emails once', async () => {
    const customer = await register();
    const other = await register('other@example.com', 'Other Customer');
    const staff = await registerStaff();
    const table = await makeTable('T1');
    const booking = await createBooking(customer.auth, table.id, 24, 2);

    const initiate = await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(201);

    const paymentId = initiate.body.id as string;
    expect(initiate.body).toMatchObject({
      bookingId: booking.id,
      provider: 'ESEWA',
      status: 'INITIATED',
      amountPaisa: 100_000,
      providerRef: paymentId,
      providerPaymentUrl: ESEWA_FORM_URL,
      booking: {
        id: booking.id,
        customerId: customer.id,
        status: 'PENDING_PAYMENT',
        table: { id: table.id, name: 'T1' },
      },
    });
    expect(initiate.body.nextAction).toEqual({
      method: 'POST',
      url: ESEWA_FORM_URL,
      fields: {
        amount: '1000',
        tax_amount: '0',
        total_amount: '1000',
        transaction_uuid: paymentId,
        product_code: ESEWA_PRODUCT_CODE,
        product_service_charge: '0',
        product_delivery_charge: '0',
        success_url: `${API_PUBLIC_URL}/${API_PREFIX}/payments/callbacks/esewa`,
        failure_url: `${API_PUBLIC_URL}/${API_PREFIX}/payments/callbacks/esewa`,
        signed_field_names: 'total_amount,transaction_uuid,product_code',
        signature: esewaHmac(
          `total_amount=1000,transaction_uuid=${paymentId},product_code=${ESEWA_PRODUCT_CODE}`,
          ESEWA_SECRET_KEY,
        ),
      },
    });

    // Add a second INITIATED payment directly to verify sibling cancellation.
    const sibling = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: PaymentProvider.KHALTI,
        amountPaisa: 100_000,
        status: PaymentStatus.INITIATED,
        providerRef: 'sibling-pidx',
      },
    });

    // Duplicate initiation supersedes earlier attempts; test that separately.
    // Here the signed callback confirms the booking and cancels the sibling.
    const payload = buildEsewaPayload({ transaction_uuid: paymentId });
    const callback = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ data: encodeEsewaData(payload) })
      .expect(302);

    const successUrl = parseRedirect(callback.headers.location);
    const expectedSuccess = new URL(SUCCESS_REDIRECT);
    expect(successUrl.origin + successUrl.pathname).toBe(
      expectedSuccess.origin + expectedSuccess.pathname,
    );
    expect(successUrl.searchParams.get('paymentId')).toBe(paymentId);
    expect(successUrl.searchParams.get('bookingId')).toBe(booking.id);

    const storedPayment = await prisma.payment.findUnique({
      where: { id: paymentId },
    });
    expect(storedPayment).toMatchObject({
      status: PaymentStatus.COMPLETED,
      providerTransactionId: 'TX-123',
    });
    expect(storedPayment?.verifiedAt).toBeTruthy();

    const storedSibling = await prisma.payment.findUnique({
      where: { id: sibling.id },
    });
    expect(storedSibling?.status).toBe(PaymentStatus.CANCELLED);
    expect(storedSibling?.failureReason).toBe(
      'Another payment was completed for this booking',
    );

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    expect(storedBooking?.status).toBe(BookingStatus.CONFIRMED);
    expect(storedBooking?.paymentDueAt).toBeNull();

    // Booking state is visible through the bookings API.
    const bookingResponse = await api()
      .get(`/api/v1/bookings/${booking.id}`)
      .set('Authorization', customer.auth)
      .expect(200);
    expect(bookingResponse.body.status).toBe('CONFIRMED');

    // Payment read endpoints enforce ownership.
    const ownPayment = await api()
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', customer.auth)
      .expect(200);
    expect(ownPayment.body.status).toBe('COMPLETED');
    const otherPayment = await api()
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', other.auth)
      .expect(404);
    expect(otherPayment.body.code).toBe('PAYMENT_NOT_FOUND');
    await api()
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', staff.auth)
      .expect(200);
    await api().get(`/api/v1/payments/${paymentId}`).expect(401);
    await api()
      .get('/api/v1/payments/not-a-uuid')
      .set('Authorization', customer.auth)
      .expect(400);

    // Confirmation email is delivered asynchronously.
    const mail = await waitForBookingEmail(booking.id);
    expect(mail.to).toBe('customer@example.com');
    expect(mail.subject).toContain('Your table booking is confirmed: T1');
    expect(mail.text).toContain('Party size: 2');
    expect(mail.text).toContain('Deposit: NPR 1,000.00');
    expect(mail.text).toContain('Window');

    // Callback replay is idempotent: success redirect, no second email.
    const replay = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ data: encodeEsewaData(payload) })
      .expect(302);
    expectSuccessRedirect(replay.headers.location);
    await sleep(300);
    expect(
      mailService.sentMessages.filter((m) => m.text.includes(booking.id)),
    ).toHaveLength(1);
    expect(
      await prisma.payment.count({
        where: { bookingId: booking.id, status: PaymentStatus.COMPLETED },
      }),
    ).toBe(1);
  });

  it('resolves concurrent completion attempts for the same booking to exactly one winner', async () => {
    const customer = await register();
    const table = await makeTable('T1');
    const booking = await createBooking(customer.auth, table.id, 24, 2);
    const paymentA = await initiateEsewa(customer.auth, booking.id);
    const paymentB = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        provider: PaymentProvider.ESEWA,
        amountPaisa: 100_000,
        status: PaymentStatus.INITIATED,
        providerRef: 'concurrent-payment-b',
      },
    });

    const callbackFor = (paymentId: string, code: string) =>
      api()
        .get('/api/v1/payments/callbacks/esewa')
        .query({
          data: encodeEsewaData(
            buildEsewaPayload({
              transaction_uuid: paymentId,
              transaction_code: code,
            }),
          ),
        });

    const responses = await Promise.all([
      callbackFor(paymentA.id, 'TX-CONCURRENT-A'),
      callbackFor(paymentB.id, 'TX-CONCURRENT-B'),
    ]);

    expect(responses.map((r) => r.status)).toEqual([302, 302]);
    const urls = responses.map((r) => parseRedirect(r.headers.location));
    const successes = urls.filter((u) => isSuccessRedirect(u));
    const failures = urls.filter((u) => !isSuccessRedirect(u));
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(['already_confirmed', 'payment_not_active']).toContain(
      failures[0].searchParams.get('reason'),
    );

    const payments = await prisma.payment.findMany({
      where: { bookingId: booking.id },
    });
    expect(
      payments.filter((p) => p.status === PaymentStatus.COMPLETED),
    ).toHaveLength(1);
    expect(
      payments.filter((p) => p.status !== PaymentStatus.COMPLETED),
    ).toHaveLength(1);
    expect(
      (await prisma.booking.findUnique({ where: { id: booking.id } }))?.status,
    ).toBe(BookingStatus.CONFIRMED);

    await waitForBookingEmail(booking.id);
    await sleep(300);
    expect(
      mailService.sentMessages.filter((m) => m.text.includes(booking.id)),
    ).toHaveLength(1);
  });

  it('validates initiation permissions, payloads and booking states; supersedes previous attempts', async () => {
    const customer = await register();
    const other = await register('other@example.com');
    const staff = await registerStaff();
    const table = await makeTable('T1');
    const booking = await createBooking(customer.auth, table.id, 24, 2);

    await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'BITCOIN' })
      .expect(400);
    await api()
      .post('/api/v1/bookings/not-a-uuid/payments')
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(400);
    await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .send({ provider: 'ESEWA' })
      .expect(401);
    const notOwned = await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', other.auth)
      .send({ provider: 'ESEWA' })
      .expect(404);
    expect(notOwned.body.code).toBe('BOOKING_NOT_FOUND');
    await api()
      .post(
        '/api/v1/bookings/00000000-0000-4000-8000-000000000000/payments',
      )
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(404);

    // Superseding: a new attempt cancels the previous INITIATED payment.
    const first = await initiateEsewa(customer.auth, booking.id);
    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-supersede',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-supersede',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: { pidx: 'pidx-supersede' },
    });
    const second = await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    expect(second.body.provider).toBe('KHALTI');
    expect(second.body.providerRef).toBe('pidx-supersede');
    const firstAfter = await prisma.payment.findUnique({
      where: { id: first.id },
    });
    expect(firstAfter?.status).toBe(PaymentStatus.CANCELLED);
    expect(firstAfter?.failureReason).toBe(
      'Superseded by a new payment attempt',
    );

    // Staff may initiate on behalf of the customer.
    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-staff',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-staff',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: { pidx: 'pidx-staff' },
    });
    const staffInit = await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', staff.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    expect(staffInit.body.status).toBe('INITIATED');

    // Confirmed booking cannot be paid again.
    const table2 = await makeTable('T2');
    const confirmedBooking = await createBooking(
      customer.auth,
      table2.id,
      24,
      2,
    );
    await prisma.booking.update({
      where: { id: confirmedBooking.id },
      data: { status: BookingStatus.CONFIRMED, paymentDueAt: null },
    });
    const alreadyConfirmed = await api()
      .post(`/api/v1/bookings/${confirmedBooking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(409);
    expect(alreadyConfirmed.body.code).toBe('BOOKING_ALREADY_CONFIRMED');

    // Expired hold is swept before payment initiation.
    const table3 = await makeTable('T3');
    const expiredBooking = await createBooking(
      customer.auth,
      table3.id,
      24,
      2,
    );
    await prisma.booking.update({
      where: { id: expiredBooking.id },
      data: { paymentDueAt: new Date(Date.now() - 60_000) },
    });
    const expired = await api()
      .post(`/api/v1/bookings/${expiredBooking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(409);
    expect(expired.body.code).toBe('BOOKING_EXPIRED');

    // Cancelled booking cannot be paid.
    const table4 = await makeTable('T4');
    const cancelledBooking = await createBooking(
      customer.auth,
      table4.id,
      24,
      2,
    );
    await api()
      .post(`/api/v1/bookings/${cancelledBooking.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({})
      .expect(200);
    const cancelled = await api()
      .post(`/api/v1/bookings/${cancelledBooking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'ESEWA' })
      .expect(409);
    expect(cancelled.body.code).toBe('BOOKING_NOT_PAYABLE');
  });

  it('eSewa: rejects tampered callbacks and drives failure flows through the status API', async () => {
    const customer = await register();
    const table = await makeTable('T1');

    const booking1 = await createBooking(customer.auth, table.id, 24, 2);
    const payment1 = await initiateEsewa(customer.auth, booking1.id);

    const valid = buildEsewaPayload({ transaction_uuid: payment1.id });
    const tampered = { ...valid, total_amount: '1.0' };
    const wrongSecret = buildEsewaPayload(
      { transaction_uuid: payment1.id },
      'wrong-secret',
    );
    const wrongAmount = buildEsewaPayload({
      transaction_uuid: payment1.id,
      total_amount: '999',
    });

    for (const payload of [tampered, wrongSecret, wrongAmount]) {
      const response = await api()
        .get('/api/v1/payments/callbacks/esewa')
        .query({ data: encodeEsewaData(payload) })
        .expect(302);
      const url = parseRedirect(response.headers.location);
      expect(url.origin + url.pathname).toBe(
        new URL(FAILURE_REDIRECT).origin + new URL(FAILURE_REDIRECT).pathname,
      );
      expect(url.searchParams.get('reason')).toBe('verification_failed');
    }

    const stillInitiated = await prisma.payment.findUnique({
      where: { id: payment1.id },
    });
    expect(stillInitiated?.status).toBe(PaymentStatus.INITIATED);
    expect(
      (await prisma.booking.findUnique({ where: { id: booking1.id } }))
        ?.status,
    ).toBe(BookingStatus.PENDING_PAYMENT);
    expect(mailService.sentMessages.filter((m) => !m.subject.includes('Verify'))).toHaveLength(0);

    const malformed = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ data: 'not-json' })
      .expect(302);
    expect(parseRedirect(malformed.headers.location).searchParams.get('reason')).toBe(
      'invalid_callback_data',
    );
    const missingRef = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .expect(302);
    expect(parseRedirect(missingRef.headers.location).searchParams.get('reason')).toBe(
      'missing_reference',
    );
    const unknown = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ transaction_uuid: '00000000-0000-4000-8000-000000000000' })
      .expect(302);
    expect(parseRedirect(unknown.headers.location).searchParams.get('reason')).toBe(
      'unknown_payment',
    );

    // Signed non-COMPLETE payload marks payment FAILED.
    const failedPayload = buildEsewaPayload({
      transaction_uuid: payment1.id,
      status: 'CANCELED',
    });
    const failedResponse = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ data: encodeEsewaData(failedPayload) })
      .expect(302);
    expect(
      parseRedirect(failedResponse.headers.location).searchParams.get('reason'),
    ).toBe('payment_not_completed');
    const failedPayment = await prisma.payment.findUnique({
      where: { id: payment1.id },
    });
    expect(failedPayment?.status).toBe(PaymentStatus.FAILED);
    expect(failedPayment?.failureReason).toBe(
      'eSewa reported status CANCELED',
    );

    // Failure redirect without data: status API NOT_FOUND -> EXPIRED.
    const booking2 = await createBooking(customer.auth, table.id, 28, 2);
    const payment2 = await initiateEsewa(customer.auth, booking2.id);
    gateway.esewaCheckStatus.mockResolvedValue({
      status: 'NOT_FOUND',
      refId: null,
      transactionUuid: payment2.id,
      totalAmountPaisa: 100_000,
      raw: { status: 'NOT_FOUND' },
    });
    const notFound = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ transaction_uuid: payment2.id })
      .expect(302);
    expect(parseRedirect(notFound.headers.location).searchParams.get('reason')).toBe(
      'payment_not_completed',
    );
    expect(
      (await prisma.payment.findUnique({ where: { id: payment2.id } }))
        ?.status,
    ).toBe(PaymentStatus.EXPIRED);

    // Failure redirect without data, but status API says COMPLETE -> success.
    const booking3 = await createBooking(customer.auth, table.id, 32, 2);
    const payment3 = await initiateEsewa(customer.auth, booking3.id);
    gateway.esewaCheckStatus.mockResolvedValue({
      status: 'COMPLETE',
      refId: 'REF-FALLBACK',
      transactionUuid: payment3.id,
      totalAmountPaisa: 100_000,
      raw: { status: 'COMPLETE' },
    });
    const fallbackSuccess = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({ transaction_uuid: payment3.id })
      .expect(302);
    expectSuccessRedirect(fallbackSuccess.headers.location);
    const payment3After = await prisma.payment.findUnique({
      where: { id: payment3.id },
    });
    expect(payment3After?.status).toBe(PaymentStatus.COMPLETED);
    expect(payment3After?.providerTransactionId).toBe('REF-FALLBACK');
    expect(
      (await prisma.booking.findUnique({ where: { id: booking3.id } }))
        ?.status,
    ).toBe(BookingStatus.CONFIRMED);
    await waitForBookingEmail(booking3.id);
  });

  it('never confirms expired-hold or cancelled bookings even with valid payment proof', async () => {
    const customer = await register();
    const table = await makeTable('T1');

    // Expired hold: booking still PENDING_PAYMENT in DB, payment INITIATED.
    const expiredBooking = await createBooking(customer.auth, table.id, 24, 2);
    const expiredPayment = await initiateEsewa(
      customer.auth,
      expiredBooking.id,
    );
    await prisma.booking.update({
      where: { id: expiredBooking.id },
      data: { paymentDueAt: new Date(Date.now() - 60_000) },
    });
    const expiredCallback = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({
        data: encodeEsewaData(
          buildEsewaPayload({ transaction_uuid: expiredPayment.id }),
        ),
      })
      .expect(302);
    expect(
      parseRedirect(expiredCallback.headers.location).searchParams.get('reason'),
    ).toBe('booking_expired');

    const expiredBookingAfter = await prisma.booking.findUnique({
      where: { id: expiredBooking.id },
    });
    expect(expiredBookingAfter?.status).toBe(BookingStatus.EXPIRED);
    const expiredPaymentAfter = await prisma.payment.findUnique({
      where: { id: expiredPayment.id },
    });
    expect(expiredPaymentAfter?.status).toBe(PaymentStatus.EXPIRED);
    expect(expiredPaymentAfter?.failureReason).toContain('hold expired');
    expect(expiredPaymentAfter?.verifiedAt).toBeNull();

    // Cancelled booking: cancelling cancels INITIATED payments, and a late
    // gateway proof can never confirm it.
    const cancelledBooking = await createBooking(
      customer.auth,
      table.id,
      30,
      2,
    );
    const cancelledPayment = await initiateEsewa(
      customer.auth,
      cancelledBooking.id,
    );
    await api()
      .post(`/api/v1/bookings/${cancelledBooking.id}/cancel`)
      .set('Authorization', customer.auth)
      .send({ reason: 'Change of plans' })
      .expect(200);
    expect(
      (
        await prisma.payment.findUnique({
          where: { id: cancelledPayment.id },
        })
      )?.status,
    ).toBe(PaymentStatus.CANCELLED);

    const lateCallback = await api()
      .get('/api/v1/payments/callbacks/esewa')
      .query({
        data: encodeEsewaData(
          buildEsewaPayload({ transaction_uuid: cancelledPayment.id }),
        ),
      })
      .expect(302);
    expect(
      parseRedirect(lateCallback.headers.location).searchParams.get('reason'),
    ).toBe('payment_not_active');
    expect(
      (await prisma.booking.findUnique({ where: { id: cancelledBooking.id } }))
        ?.status,
    ).toBe(BookingStatus.CANCELLED);
    expect(
      await prisma.payment.count({
        where: {
          bookingId: { in: [expiredBooking.id, cancelledBooking.id] },
          status: PaymentStatus.COMPLETED,
        },
      }),
    ).toBe(0);

    await sleep(300);
    expect(mailService.sentMessages.filter((m) => !m.subject.includes('Verify'))).toHaveLength(0);
  });

  it('Khalti: initiates via API, ignores client callback status, verifies with lookup and handles failures', async () => {
    const customer = await register();
    const table = await makeTable('T1');

    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-e2e-1',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-e2e-1',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: { pidx: 'pidx-e2e-1' },
    });
    const booking = await createBooking(customer.auth, table.id, 24, 2);
    const initiate = await api()
      .post(`/api/v1/bookings/${booking.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    const paymentId = initiate.body.id as string;
    expect(initiate.body).toMatchObject({
      provider: 'KHALTI',
      status: 'INITIATED',
      amountPaisa: 100_000,
      providerRef: 'pidx-e2e-1',
      providerPaymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-e2e-1',
    });
    expect(initiate.body.nextAction).toEqual({
      method: 'GET',
      url: 'https://test-pay.khalti.com/?pidx=pidx-e2e-1',
    });
    expect(gateway.khaltiInitiate).toHaveBeenCalledWith({
      paymentId,
      amountPaisa: 100_000,
      returnUrl: `${API_PUBLIC_URL}/${API_PREFIX}/payments/callbacks/khalti`,
      websiteUrl: API_PUBLIC_URL,
      customer: {
        name: 'Test Customer',
        email: 'customer@example.com',
        phone: null,
      },
    });

    // Pending lookup: client claims Completed, but lookup rules.
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-e2e-1',
      status: 'Pending',
      totalAmountPaisa: 100_000,
      transactionId: null,
      raw: { status: 'Pending' },
    });
    const pending = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({
        pidx: 'pidx-e2e-1',
        status: 'Completed',
        total_amount: '100000',
        transaction_id: 'fake',
      })
      .expect(302);
    expect(parseRedirect(pending.headers.location).searchParams.get('reason')).toBe(
      'payment_pending',
    );
    expect(
      (await prisma.payment.findUnique({ where: { id: paymentId } }))?.status,
    ).toBe(PaymentStatus.INITIATED);

    // Amount mismatch from lookup is rejected.
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-e2e-1',
      status: 'Completed',
      totalAmountPaisa: 5_000,
      transactionId: 'KH-TX',
      raw: { status: 'Completed', total_amount: 5000 },
    });
    const mismatch = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'pidx-e2e-1' })
      .expect(302);
    expect(
      parseRedirect(mismatch.headers.location).searchParams.get('reason'),
    ).toBe('verification_failed');
    expect(
      (await prisma.payment.findUnique({ where: { id: paymentId } }))?.status,
    ).toBe(PaymentStatus.INITIATED);

    // Verified Completed lookup confirms the booking and sends one email.
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-e2e-1',
      status: 'Completed',
      totalAmountPaisa: 100_000,
      transactionId: 'KH-TX-1',
      raw: { status: 'Completed', total_amount: 100000, transaction_id: 'KH-TX-1' },
    });
    const success = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'pidx-e2e-1', status: 'Completed' })
      .expect(302);
    const successUrl = parseRedirect(success.headers.location);
    expect(successUrl.searchParams.get('paymentId')).toBe(paymentId);
    expect(successUrl.searchParams.get('bookingId')).toBe(booking.id);

    const completedPayment = await prisma.payment.findUnique({
      where: { id: paymentId },
    });
    expect(completedPayment).toMatchObject({
      status: PaymentStatus.COMPLETED,
      providerTransactionId: 'KH-TX-1',
    });
    expect(
      (await prisma.booking.findUnique({ where: { id: booking.id } }))?.status,
    ).toBe(BookingStatus.CONFIRMED);
    await waitForBookingEmail(booking.id);

    const replay = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'pidx-e2e-1' })
      .expect(302);
    expectSuccessRedirect(replay.headers.location);
    await sleep(300);
    expect(
      mailService.sentMessages.filter((m) => m.text.includes(booking.id)),
    ).toHaveLength(1);

    // Expired link and user cancellation.
    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-e2e-2',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-e2e-2',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: {},
    });
    const booking2 = await createBooking(customer.auth, table.id, 28, 2);
    const pay2 = await api()
      .post(`/api/v1/bookings/${booking2.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-e2e-2',
      status: 'Expired',
      totalAmountPaisa: 100_000,
      transactionId: null,
      raw: { status: 'Expired' },
    });
    const expired = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'pidx-e2e-2' })
      .expect(302);
    expect(parseRedirect(expired.headers.location).searchParams.get('reason')).toBe(
      'payment_expired',
    );
    expect(
      (await prisma.payment.findUnique({ where: { id: pay2.body.id } }))
        ?.status,
    ).toBe(PaymentStatus.EXPIRED);

    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-e2e-3',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-e2e-3',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: {},
    });
    const booking3 = await createBooking(customer.auth, table.id, 32, 2);
    const pay3 = await api()
      .post(`/api/v1/bookings/${booking3.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-e2e-3',
      status: 'User canceled',
      totalAmountPaisa: 100_000,
      transactionId: null,
      raw: { status: 'User canceled' },
    });
    const canceled = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'pidx-e2e-3' })
      .expect(302);
    expect(
      parseRedirect(canceled.headers.location).searchParams.get('reason'),
    ).toBe('payment_cancelled');
    const pay3After = await prisma.payment.findUnique({
      where: { id: pay3.body.id },
    });
    expect(pay3After?.status).toBe(PaymentStatus.FAILED);
    expect(pay3After?.failureReason).toBe('Payment cancelled by user');

    // Unknown / missing pidx.
    const unknown = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .query({ pidx: 'unknown-pidx' })
      .expect(302);
    expect(parseRedirect(unknown.headers.location).searchParams.get('reason')).toBe(
      'unknown_payment',
    );
    const missing = await api()
      .get('/api/v1/payments/callbacks/khalti')
      .expect(302);
    expect(parseRedirect(missing.headers.location).searchParams.get('reason')).toBe(
      'missing_reference',
    );

    // Gateway initiation failure -> 502, payment recorded FAILED.
    gateway.khaltiInitiate.mockRejectedValue(
      new PaymentGatewayError('Invalid token.', 'KHALTI'),
    );
    const booking4 = await createBooking(customer.auth, table.id, 36, 2);
    const gatewayError = await api()
      .post(`/api/v1/bookings/${booking4.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(502);
    expect(gatewayError.body.code).toBe('PAYMENT_GATEWAY_ERROR');
    const failedInit = await prisma.payment.findFirst({
      where: { bookingId: booking4.id },
    });
    expect(failedInit?.status).toBe(PaymentStatus.FAILED);
    expect(failedInit?.failureReason).toBe('Failed to initiate Khalti payment');
  });

  it('GET /payments/:id lazily reconciles INITIATED payments and confirms on verified completion', async () => {
    const customer = await register();
    const other = await register('other@example.com');
    const table = await makeTable('T1');

    // eSewa lazy reconcile via status API.
    const booking1 = await createBooking(customer.auth, table.id, 24, 2);
    const payment1 = await initiateEsewa(customer.auth, booking1.id);
    gateway.esewaCheckStatus.mockResolvedValue({
      status: 'COMPLETE',
      refId: 'REF-LAZY',
      transactionUuid: payment1.id,
      totalAmountPaisa: 100_000,
      raw: { status: 'COMPLETE' },
    });
    const lazyEsewa = await api()
      .get(`/api/v1/payments/${payment1.id}`)
      .set('Authorization', customer.auth)
      .expect(200);
    expect(lazyEsewa.body).toMatchObject({
      id: payment1.id,
      status: 'COMPLETED',
      providerTransactionId: 'REF-LAZY',
    });
    expect(
      (await prisma.booking.findUnique({ where: { id: booking1.id } }))?.status,
    ).toBe(BookingStatus.CONFIRMED);
    await waitForBookingEmail(booking1.id);

    // Khalti lazy reconcile via lookup.
    gateway.khaltiInitiate.mockResolvedValue({
      pidx: 'pidx-lazy',
      paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-lazy',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      raw: {},
    });
    const booking2 = await createBooking(customer.auth, table.id, 28, 2);
    const payment2 = await api()
      .post(`/api/v1/bookings/${booking2.id}/payments`)
      .set('Authorization', customer.auth)
      .send({ provider: 'KHALTI' })
      .expect(201);
    gateway.khaltiLookup.mockResolvedValue({
      pidx: 'pidx-lazy',
      status: 'Completed',
      totalAmountPaisa: 100_000,
      transactionId: 'KH-LAZY',
      raw: { status: 'Completed', total_amount: 100000, transaction_id: 'KH-LAZY' },
    });
    const lazyKhalti = await api()
      .get(`/api/v1/payments/${payment2.body.id}`)
      .set('Authorization', customer.auth)
      .expect(200);
    expect(lazyKhalti.body).toMatchObject({
      status: 'COMPLETED',
      providerTransactionId: 'KH-LAZY',
    });
    expect(
      (await prisma.booking.findUnique({ where: { id: booking2.id } }))?.status,
    ).toBe(BookingStatus.CONFIRMED);
    await waitForBookingEmail(booking2.id);

    // Ownership is still enforced on lazy reconciliation reads.
    const otherRead = await api()
      .get(`/api/v1/payments/${payment1.id}`)
      .set('Authorization', other.auth)
      .expect(404);
    expect(otherRead.body.code).toBe('PAYMENT_NOT_FOUND');
  });
});
