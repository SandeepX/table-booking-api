import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
} from '../../generated/prisma/client';
import { BookingsRepository } from '../bookings/bookings.repository';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PaymentGatewayClient,
  PaymentGatewayError,
} from './payment-gateway.client';
import { esewaHmac } from './payment-signature.util';
import {
  BookingForPayment,
  CompletePaymentResult,
  PaymentWithBooking,
  PaymentsRepository,
} from './payments.repository';
import { PaymentsService } from './payments.service';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';
const BOOKING_ID = '22222222-2222-4222-8222-222222222222';
const TABLE_ID = '33333333-3333-4333-8333-333333333333';
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_CUSTOMER_ID = '55555555-5555-4555-8555-555555555555';
const STAFF_ID = '66666666-6666-4666-8666-666666666666';

const SECRET = 'test-esewa-secret';
const FORM_URL = 'https://rc-epay.esewa.np/api/epay/main/v2/form';
const PRODUCT_CODE = 'EPAYTEST';

const customerActor: AuthenticatedUser = {
  id: CUSTOMER_ID,
  email: 'customer@example.com',
  role: 'CUSTOMER',
};
const otherActor: AuthenticatedUser = {
  id: OTHER_CUSTOMER_ID,
  email: 'other@example.com',
  role: 'CUSTOMER',
};
const staffActor: AuthenticatedUser = {
  id: STAFF_ID,
  email: 'staff@example.com',
  role: 'STAFF',
};

const HOUR = 60 * 60 * 1000;

function makeConfig(): ConfigService {
  const values: Record<string, string> = {
    API_PUBLIC_URL: 'http://localhost:3000',
    API_PREFIX: 'api/v1',
    PAYMENT_SUCCESS_REDIRECT_URL: 'http://localhost:3000/payment/success',
    PAYMENT_FAILURE_REDIRECT_URL: 'http://localhost:3000/payment/failure',
  };
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
    getOrThrow: jest.fn((key: string) => {
      if (key in values) return values[key];
      throw new Error(`missing ${key}`);
    }),
  } as unknown as ConfigService;
}

function makeBooking(
  overrides: Partial<BookingForPayment> = {},
): BookingForPayment {
  const startsAt = new Date(Date.now() + 24 * HOUR);
  return {
    id: BOOKING_ID,
    customerId: CUSTOMER_ID,
    status: BookingStatus.PENDING_PAYMENT,
    paymentDueAt: new Date(Date.now() + 15 * 60 * 1000),
    tableId: TABLE_ID,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 2 * HOUR),
    depositAmountPaisa: 100_000,
    customer: {
      id: CUSTOMER_ID,
      name: 'Test Customer',
      email: 'customer@example.com',
      phone: null,
    },
    table: { id: TABLE_ID, name: 'T1' },
    ...overrides,
  };
}

function makePayment(
  overrides: Partial<PaymentWithBooking> = {},
): PaymentWithBooking {
  const startsAt = new Date(Date.now() + 24 * HOUR);
  return {
    id: PAYMENT_ID,
    bookingId: BOOKING_ID,
    provider: PaymentProvider.ESEWA,
    status: PaymentStatus.INITIATED,
    amountPaisa: 100_000,
    providerRef: PAYMENT_ID,
    providerPaymentUrl: FORM_URL,
    providerTransactionId: null,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    failureReason: null,
    rawResponse: null,
    verifiedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    booking: {
      id: BOOKING_ID,
      customerId: CUSTOMER_ID,
      status: BookingStatus.PENDING_PAYMENT,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * HOUR),
      depositAmountPaisa: 100_000,
      paymentDueAt: new Date(Date.now() + 15 * 60 * 1000),
      table: { id: TABLE_ID, name: 'T1' },
    },
    ...overrides,
  };
}

function makeEsewaCallbackData(
  payloadOverrides: Record<string, unknown> = {},
  secret = SECRET,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    transaction_code: 'TX-123',
    status: 'COMPLETE',
    total_amount: '1000.0',
    transaction_uuid: PAYMENT_ID,
    product_code: PRODUCT_CODE,
    signed_field_names:
      'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names',
    ...payloadOverrides,
  };
  const message = String(payload.signed_field_names)
    .split(',')
    .map((field) => `${field}=${String(payload[field] ?? '')}`)
    .join(',');
  payload.signature = esewaHmac(message, secret);
  return payload;
}

function encodeData(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

describe('PaymentsService', () => {
  let payments: jest.Mocked<PaymentsRepository>;
  let bookings: jest.Mocked<BookingsRepository>;
  let gateway: jest.Mocked<PaymentGatewayClient>;
  let notifications: jest.Mocked<NotificationsService>;
  let service: PaymentsService;

  beforeEach(() => {
    payments = {
      findBookingForPayment: jest.fn(),
      createInitiated: jest.fn(),
      attachProviderDetails: jest.fn(),
      findByIdWithBooking: jest.fn(),
      findByProviderRef: jest.fn(),
      markNotCompleted: jest.fn(),
      completeAndConfirm: jest.fn(),
    } as unknown as jest.Mocked<PaymentsRepository>;

    bookings = {
      sweepExpiredHolds: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<BookingsRepository>;

    gateway = {
      getEsewaFormConfig: jest.fn().mockReturnValue({
        formUrl: FORM_URL,
        productCode: PRODUCT_CODE,
        secretKey: SECRET,
      }),
      esewaCheckStatus: jest.fn(),
      khaltiInitiate: jest.fn(),
      khaltiLookup: jest.fn(),
    } as unknown as jest.Mocked<PaymentGatewayClient>;

    notifications = {
      enqueueBookingConfirmation: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<NotificationsService>;

    service = new PaymentsService(
      payments,
      bookings,
      gateway,
      notifications,
      makeConfig(),
    );
  });

  describe('initiate', () => {
    it('initiates an eSewa payment with signed POST form fields', async () => {
      const booking = makeBooking();
      payments.findBookingForPayment.mockResolvedValue(booking);
      const created = makePayment();
      payments.createInitiated.mockResolvedValue(created);
      const attached = makePayment({ providerRef: PAYMENT_ID });
      payments.attachProviderDetails.mockResolvedValue(attached);

      const result = await service.initiate(
        BOOKING_ID,
        { provider: PaymentProvider.ESEWA },
        customerActor,
      );

      expect(bookings.sweepExpiredHolds).toHaveBeenCalledTimes(1);
      expect(payments.createInitiated).toHaveBeenCalledWith({
        bookingId: BOOKING_ID,
        provider: PaymentProvider.ESEWA,
        amountPaisa: 100_000,
      });
      const fields = {
        amount: '1000',
        tax_amount: '0',
        total_amount: '1000',
        transaction_uuid: PAYMENT_ID,
        product_code: PRODUCT_CODE,
        product_service_charge: '0',
        product_delivery_charge: '0',
        success_url:
          'http://localhost:3000/api/v1/payments/callbacks/esewa',
        failure_url:
          'http://localhost:3000/api/v1/payments/callbacks/esewa',
        signed_field_names: 'total_amount,transaction_uuid,product_code',
        signature: esewaHmac(
          `total_amount=1000,transaction_uuid=${PAYMENT_ID},product_code=${PRODUCT_CODE}`,
          SECRET,
        ),
      };
      expect(payments.attachProviderDetails).toHaveBeenCalledWith(PAYMENT_ID, {
        providerRef: PAYMENT_ID,
        providerPaymentUrl: FORM_URL,
        expiresAt: booking.paymentDueAt,
        rawResponse: { formUrl: FORM_URL, fields },
      });
      expect(result.nextAction).toEqual({
        method: 'POST',
        url: FORM_URL,
        fields,
      });
      expect(result.status).toBe(PaymentStatus.INITIATED);
    });

    it('initiates a Khalti payment through the server-side checkout API', async () => {
      const booking = makeBooking();
      payments.findBookingForPayment.mockResolvedValue(booking);
      const created = makePayment({
        provider: PaymentProvider.KHALTI,
        providerRef: null,
        providerPaymentUrl: null,
      });
      payments.createInitiated.mockResolvedValue(created);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      gateway.khaltiInitiate.mockResolvedValue({
        pidx: 'pidx-1',
        paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-1',
        expiresAt,
        raw: { pidx: 'pidx-1' },
      });
      payments.attachProviderDetails.mockResolvedValue(
        makePayment({
          provider: PaymentProvider.KHALTI,
          providerRef: 'pidx-1',
          providerPaymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-1',
          expiresAt,
        }),
      );

      const result = await service.initiate(
        BOOKING_ID,
        { provider: PaymentProvider.KHALTI },
        customerActor,
      );

      expect(gateway.khaltiInitiate).toHaveBeenCalledWith({
        paymentId: PAYMENT_ID,
        amountPaisa: 100_000,
        returnUrl: 'http://localhost:3000/api/v1/payments/callbacks/khalti',
        websiteUrl: 'http://localhost:3000',
        customer: {
          name: 'Test Customer',
          email: 'customer@example.com',
          phone: null,
        },
      });
      expect(payments.attachProviderDetails).toHaveBeenCalledWith(PAYMENT_ID, {
        providerRef: 'pidx-1',
        providerPaymentUrl: 'https://test-pay.khalti.com/?pidx=pidx-1',
        expiresAt,
        rawResponse: { pidx: 'pidx-1' },
      });
      expect(result.nextAction).toEqual({
        method: 'GET',
        url: 'https://test-pay.khalti.com/?pidx=pidx-1',
      });
    });

    it('marks the payment FAILED and returns 502 when Khalti initiation fails', async () => {
      payments.findBookingForPayment.mockResolvedValue(makeBooking());
      payments.createInitiated.mockResolvedValue(
        makePayment({ provider: PaymentProvider.KHALTI }),
      );
      gateway.khaltiInitiate.mockRejectedValue(
        new PaymentGatewayError('Invalid token.', 'KHALTI'),
      );

      await expect(
        service.initiate(
          BOOKING_ID,
          { provider: PaymentProvider.KHALTI },
          customerActor,
        ),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.FAILED,
        'Failed to initiate Khalti payment',
      );
    });

    it('enforces ownership and booking state before creating a payment', async () => {
      payments.findBookingForPayment.mockResolvedValue(null);
      await expect(
        service.initiate(
          BOOKING_ID,
          { provider: PaymentProvider.ESEWA },
          customerActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      payments.findBookingForPayment.mockResolvedValue(
        makeBooking({ customerId: OTHER_CUSTOMER_ID }),
      );
      await expect(
        service.initiate(
          BOOKING_ID,
          { provider: PaymentProvider.ESEWA },
          customerActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      // Staff may initiate on behalf of a customer.
      payments.findBookingForPayment.mockResolvedValue(
        makeBooking({ customerId: OTHER_CUSTOMER_ID }),
      );
      payments.createInitiated.mockResolvedValue(makePayment());
      payments.attachProviderDetails.mockResolvedValue(makePayment());
      await expect(
        service.initiate(
          BOOKING_ID,
          { provider: PaymentProvider.ESEWA },
          staffActor,
        ),
      ).resolves.toMatchObject({ id: PAYMENT_ID });

      const cases: Array<{
        booking: Partial<BookingForPayment>;
        status: number;
        code: string;
      }> = [
        {
          booking: { status: BookingStatus.CONFIRMED },
          status: 409,
          code: 'BOOKING_ALREADY_CONFIRMED',
        },
        {
          booking: { status: BookingStatus.EXPIRED },
          status: 409,
          code: 'BOOKING_EXPIRED',
        },
        {
          booking: { status: BookingStatus.CANCELLED },
          status: 409,
          code: 'BOOKING_NOT_PAYABLE',
        },
        {
          booking: {
            status: BookingStatus.PENDING_PAYMENT,
            paymentDueAt: new Date(Date.now() - 60_000),
          },
          status: 409,
          code: 'BOOKING_EXPIRED',
        },
      ];
      payments.createInitiated.mockClear();
      for (const testCase of cases) {
        payments.findBookingForPayment.mockResolvedValue(
          makeBooking(testCase.booking),
        );
        await expect(
          service.initiate(
            BOOKING_ID,
            { provider: PaymentProvider.ESEWA },
            customerActor,
          ),
        ).rejects.toMatchObject({
          status: testCase.status,
          response: { errorCode: testCase.code },
        });
      }
      expect(payments.createInitiated).not.toHaveBeenCalled();
    });
  });

  describe('getById (lazy reconciliation)', () => {
    it('hides other customers payments behind 404 and lets staff read any', async () => {
      payments.findByIdWithBooking.mockResolvedValue(null);
      await expect(
        service.getById(PAYMENT_ID, customerActor),
      ).rejects.toMatchObject({
        status: 404,
        response: { errorCode: 'PAYMENT_NOT_FOUND' },
      });

      payments.findByIdWithBooking.mockResolvedValue(
        makePayment({
          status: PaymentStatus.COMPLETED,
          booking: { ...makePayment().booking, customerId: OTHER_CUSTOMER_ID },
        }),
      );
      await expect(
        service.getById(PAYMENT_ID, customerActor),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getById(PAYMENT_ID, staffActor)).resolves.toMatchObject(
        { id: PAYMENT_ID },
      );
    });

    it('completes an eSewa payment when the status API reports COMPLETE', async () => {
      const initiated = makePayment();
      const completed = makePayment({
        status: PaymentStatus.COMPLETED,
        providerTransactionId: 'REF-1',
        verifiedAt: new Date(),
      });
      payments.findByIdWithBooking
        .mockResolvedValueOnce(initiated)
        .mockResolvedValueOnce(completed);
      gateway.esewaCheckStatus.mockResolvedValue({
        status: 'COMPLETE',
        refId: 'REF-1',
        transactionUuid: PAYMENT_ID,
        totalAmountPaisa: 100_000,
        raw: { status: 'COMPLETE' },
      });
      payments.completeAndConfirm.mockResolvedValue({
        kind: 'completed',
        payment: completed,
      });

      const result = await service.getById(PAYMENT_ID, customerActor);

      expect(result.status).toBe(PaymentStatus.COMPLETED);
      expect(payments.completeAndConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: PAYMENT_ID,
          bookingId: BOOKING_ID,
          transactionId: 'REF-1',
        }),
      );
      expect(notifications.enqueueBookingConfirmation).toHaveBeenCalledWith(
        BOOKING_ID,
      );
    });

    it('does not complete when the gateway amount mismatches and tolerates gateway errors', async () => {
      const initiated = makePayment();
      payments.findByIdWithBooking
        .mockResolvedValueOnce(initiated)
        .mockResolvedValueOnce(initiated);
      gateway.esewaCheckStatus.mockResolvedValue({
        status: 'COMPLETE',
        refId: 'REF-1',
        transactionUuid: PAYMENT_ID,
        totalAmountPaisa: 50_000,
        raw: {},
      });
      await service.getById(PAYMENT_ID, customerActor);
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();

      payments.findByIdWithBooking
        .mockResolvedValueOnce(initiated)
        .mockResolvedValueOnce(initiated);
      gateway.esewaCheckStatus.mockRejectedValue(new Error('timeout'));
      const result = await service.getById(PAYMENT_ID, customerActor);
      expect(result.status).toBe(PaymentStatus.INITIATED);
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();
    });

    it('reconciles Khalti payments through lookup and marks Expired links', async () => {
      const initiated = makePayment({
        provider: PaymentProvider.KHALTI,
        providerRef: 'pidx-1',
        providerPaymentUrl: 'https://pay/pidx-1',
      });
      payments.findByIdWithBooking
        .mockResolvedValueOnce(initiated)
        .mockResolvedValueOnce(initiated);
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Expired',
        totalAmountPaisa: 100_000,
        transactionId: null,
        raw: {},
      });

      await service.getById(PAYMENT_ID, customerActor);

      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.EXPIRED,
        'Khalti payment link expired',
      );

      payments.findByIdWithBooking
        .mockResolvedValueOnce(initiated)
        .mockResolvedValueOnce(
          makePayment({
            provider: PaymentProvider.KHALTI,
            status: PaymentStatus.COMPLETED,
          }),
        );
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Completed',
        totalAmountPaisa: 100_000,
        transactionId: 'KH-TX',
        raw: { status: 'Completed' },
      });
      payments.completeAndConfirm.mockResolvedValue({
        kind: 'completed',
        payment: makePayment({ status: PaymentStatus.COMPLETED }),
      });

      await service.getById(PAYMENT_ID, customerActor);
      expect(payments.completeAndConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ transactionId: 'KH-TX' }),
      );
    });
  });

  describe('eSewa callback', () => {
    it('verifies the signed data, confirms the booking, enqueues email and redirects to success', async () => {
      const initiated = makePayment();
      const completed = makePayment({
        status: PaymentStatus.COMPLETED,
        booking: { ...makePayment().booking, status: BookingStatus.CONFIRMED },
      });
      payments.findByIdWithBooking.mockResolvedValue(initiated);
      const payload = makeEsewaCallbackData();

      const complete: CompletePaymentResult = {
        kind: 'completed',
        payment: completed,
      };
      payments.completeAndConfirm.mockResolvedValue(complete);

      const redirect = await service.handleEsewaCallback({
        data: encodeData(payload),
      });

      const url = new URL(redirect);
      expect(url.origin + url.pathname).toBe(
        'http://localhost:3000/payment/success',
      );
      expect(url.searchParams.get('paymentId')).toBe(PAYMENT_ID);
      expect(url.searchParams.get('bookingId')).toBe(BOOKING_ID);

      expect(payments.completeAndConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: PAYMENT_ID,
          bookingId: BOOKING_ID,
          transactionId: 'TX-123',
        }),
      );
      expect(notifications.enqueueBookingConfirmation).toHaveBeenCalledTimes(1);
    });

    it('tolerates base64 data whose "+" was decoded to a space in the query string', async () => {
      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      payments.completeAndConfirm.mockResolvedValue({
        kind: 'completed',
        payment: makePayment({ status: PaymentStatus.COMPLETED }),
      });
      const payload = makeEsewaCallbackData();
      // Ensure the base64 payload contains a '+' if possible; either way the
      // spaces are normalised back to '+' before decoding.
      const data = encodeData(payload).replace(/\+/g, ' ');
      const redirect = await service.handleEsewaCallback({ data });
      expect(redirect).toContain('/payment/success');
    });

    it('rejects tampered signatures, amounts, product codes and transactions', async () => {
      payments.findByIdWithBooking.mockResolvedValue(makePayment());

      const valid = makeEsewaCallbackData();
      const tampered = { ...valid, total_amount: '1.0' };
      const wrongSecret = makeEsewaCallbackData({}, 'other-secret');
      const wrongProduct = makeEsewaCallbackData(
        { product_code: 'OTHER' },
        SECRET,
      );
      const wrongAmountSigned = makeEsewaCallbackData(
        { total_amount: '999' },
        SECRET,
      );

      for (const payload of [
        tampered,
        wrongSecret,
        wrongProduct,
        wrongAmountSigned,
      ]) {
        const redirect = await service.handleEsewaCallback({
          data: encodeData(payload),
        });
        const url = new URL(redirect);
        expect(url.origin + url.pathname).toBe(
          'http://localhost:3000/payment/failure',
        );
        expect(url.searchParams.get('reason')).toBe('verification_failed');
      }
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();
      expect(notifications.enqueueBookingConfirmation).not.toHaveBeenCalled();
    });

    it('handles malformed data, unknown payments and non-COMPLETE statuses', async () => {
      const badData = await service.handleEsewaCallback({ data: '!!!' });
      expect(new URL(badData).searchParams.get('reason')).toBe(
        'invalid_callback_data',
      );

      payments.findByIdWithBooking.mockResolvedValueOnce(null);
      const unknown = await service.handleEsewaCallback({
        data: encodeData(makeEsewaCallbackData()),
      });
      expect(new URL(unknown).searchParams.get('reason')).toBe(
        'unknown_payment',
      );

      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      const failed = await service.handleEsewaCallback({
        data: encodeData(makeEsewaCallbackData({ status: 'CANCELED' })),
      });
      expect(new URL(failed).searchParams.get('reason')).toBe(
        'payment_not_completed',
      );
      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.FAILED,
        'eSewa reported status CANCELED',
      );
    });

    it('is idempotent for an already completed payment and does not re-enqueue email', async () => {
      payments.findByIdWithBooking.mockResolvedValue(
        makePayment({ status: PaymentStatus.COMPLETED }),
      );
      const redirect = await service.handleEsewaCallback({
        data: encodeData(makeEsewaCallbackData()),
      });
      expect(redirect).toContain('/payment/success');
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();
      expect(notifications.enqueueBookingConfirmation).not.toHaveBeenCalled();
    });

    it('does not enqueue email when completion ends as already_completed or not confirmable', async () => {
      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      payments.completeAndConfirm.mockResolvedValueOnce({
        kind: 'already_completed',
        payment: makePayment({ status: PaymentStatus.COMPLETED }),
      });
      const redirect = await service.handleEsewaCallback({
        data: encodeData(makeEsewaCallbackData()),
      });
      expect(redirect).toContain('/payment/success');
      expect(notifications.enqueueBookingConfirmation).not.toHaveBeenCalled();

      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      payments.completeAndConfirm.mockResolvedValueOnce({
        kind: 'booking_not_confirmable',
        payment: makePayment({ status: PaymentStatus.FAILED }),
        reason: 'booking_expired',
      });
      const failed = await service.handleEsewaCallback({
        data: encodeData(makeEsewaCallbackData()),
      });
      const url = new URL(failed);
      expect(url.pathname).toBe('/payment/failure');
      expect(url.searchParams.get('reason')).toBe('booking_expired');
      expect(notifications.enqueueBookingConfirmation).not.toHaveBeenCalled();
    });

    it('falls back to the status API when the redirect has no data', async () => {
      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      gateway.esewaCheckStatus.mockResolvedValue({
        status: 'COMPLETE',
        refId: 'REF-9',
        transactionUuid: PAYMENT_ID,
        totalAmountPaisa: 100_000,
        raw: {},
      });
      payments.completeAndConfirm.mockResolvedValue({
        kind: 'completed',
        payment: makePayment({ status: PaymentStatus.COMPLETED }),
      });

      const redirect = await service.handleEsewaCallback({
        transaction_uuid: PAYMENT_ID,
      });
      expect(redirect).toContain('/payment/success');
      expect(gateway.esewaCheckStatus).toHaveBeenCalledWith({
        transactionUuid: PAYMENT_ID,
        amountPaisa: 100_000,
      });

      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      gateway.esewaCheckStatus.mockResolvedValue({
        status: 'NOT_FOUND',
        refId: null,
        transactionUuid: PAYMENT_ID,
        totalAmountPaisa: 100_000,
        raw: {},
      });
      const notFound = await service.handleEsewaCallback({
        transaction_uuid: PAYMENT_ID,
      });
      expect(new URL(notFound).searchParams.get('reason')).toBe(
        'payment_not_completed',
      );
      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.EXPIRED,
        'eSewa reported status NOT_FOUND',
      );

      payments.findByIdWithBooking.mockResolvedValue(makePayment());
      gateway.esewaCheckStatus.mockResolvedValue({
        status: 'PENDING',
        refId: null,
        transactionUuid: PAYMENT_ID,
        totalAmountPaisa: 100_000,
        raw: {},
      });
      const pending = await service.handleEsewaCallback({
        transaction_uuid: PAYMENT_ID,
      });
      expect(new URL(pending).searchParams.get('reason')).toBe(
        'payment_pending',
      );

      const missing = await service.handleEsewaCallback({});
      expect(new URL(missing).searchParams.get('reason')).toBe(
        'missing_reference',
      );
    });
  });

  describe('Khalti callback', () => {
    const initiatedKhalti = () =>
      makePayment({
        provider: PaymentProvider.KHALTI,
        providerRef: 'pidx-1',
        providerPaymentUrl: 'https://pay/pidx-1',
      });

    it('confirms only when lookup reports Completed with a matching amount', async () => {
      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Completed',
        totalAmountPaisa: 100_000,
        transactionId: 'KH-TX',
        raw: { status: 'Completed' },
      });
      payments.completeAndConfirm.mockResolvedValue({
        kind: 'completed',
        payment: makePayment({
          provider: PaymentProvider.KHALTI,
          status: PaymentStatus.COMPLETED,
        }),
      });

      const redirect = await service.handleKhaltiCallback({
        pidx: 'pidx-1',
        status: 'Completed',
        total_amount: '100000',
      });
      expect(redirect).toContain('/payment/success');
      expect(payments.findByProviderRef).toHaveBeenCalledWith(
        PaymentProvider.KHALTI,
        'pidx-1',
      );
      expect(payments.completeAndConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ transactionId: 'KH-TX' }),
      );
      expect(notifications.enqueueBookingConfirmation).toHaveBeenCalledWith(
        BOOKING_ID,
      );

      // Client-supplied "Completed" is ignored if lookup says otherwise.
      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Pending',
        totalAmountPaisa: 100_000,
        transactionId: null,
        raw: {},
      });
      payments.completeAndConfirm.mockClear();
      const pending = await service.handleKhaltiCallback({
        pidx: 'pidx-1',
        status: 'Completed',
      });
      expect(new URL(pending).searchParams.get('reason')).toBe(
        'payment_pending',
      );
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();

      // Amount mismatch is never accepted.
      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Completed',
        totalAmountPaisa: 1_000,
        transactionId: 'KH-TX',
        raw: {},
      });
      const mismatch = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(new URL(mismatch).searchParams.get('reason')).toBe(
        'verification_failed',
      );
      expect(payments.completeAndConfirm).not.toHaveBeenCalled();
    });

    it('marks Expired and User canceled lookups and handles errors/unknown pidx', async () => {
      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'Expired',
        totalAmountPaisa: 100_000,
        transactionId: null,
        raw: {},
      });
      const expired = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(new URL(expired).searchParams.get('reason')).toBe(
        'payment_expired',
      );
      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.EXPIRED,
        'Khalti payment link expired',
      );

      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockResolvedValue({
        pidx: 'pidx-1',
        status: 'User canceled',
        totalAmountPaisa: 100_000,
        transactionId: null,
        raw: {},
      });
      const canceled = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(new URL(canceled).searchParams.get('reason')).toBe(
        'payment_cancelled',
      );
      expect(payments.markNotCompleted).toHaveBeenCalledWith(
        PAYMENT_ID,
        PaymentStatus.FAILED,
        'Payment cancelled by user',
      );

      payments.findByProviderRef.mockResolvedValue(initiatedKhalti());
      gateway.khaltiLookup.mockRejectedValue(new Error('down'));
      const unavailable = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(new URL(unavailable).searchParams.get('reason')).toBe(
        'gateway_unavailable',
      );

      payments.findByProviderRef.mockResolvedValue(null);
      const unknown = await service.handleKhaltiCallback({ pidx: 'nope' });
      expect(new URL(unknown).searchParams.get('reason')).toBe(
        'unknown_payment',
      );

      const missing = await service.handleKhaltiCallback({});
      expect(new URL(missing).searchParams.get('reason')).toBe(
        'missing_reference',
      );
    });

    it('is idempotent for already completed payments and rejects inactive ones', async () => {
      payments.findByProviderRef.mockResolvedValue(
        makePayment({ status: PaymentStatus.COMPLETED }),
      );
      const success = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(success).toContain('/payment/success');
      expect(gateway.khaltiLookup).not.toHaveBeenCalled();

      payments.findByProviderRef.mockResolvedValue(
        makePayment({ status: PaymentStatus.CANCELLED }),
      );
      const inactive = await service.handleKhaltiCallback({ pidx: 'pidx-1' });
      expect(new URL(inactive).searchParams.get('reason')).toBe(
        'payment_not_active',
      );
    });
  });
});
