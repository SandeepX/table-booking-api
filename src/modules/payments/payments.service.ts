import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  Role,
} from '../../generated/prisma/client';
import { BookingsRepository } from '../bookings/bookings.repository';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { nptWallClock } from '../../common/utils/npt-time';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { PaymentNextActionDto } from './dto/payment-response.dto';
import {
  EsewaStatusResult,
  KhaltiInitiateResult,
  KhaltiLookupResult,
  PaymentGatewayClient,
  PaymentGatewayError,
} from './payment-gateway.client';
import {
  buildEsewaFormFields,
  rupeesToPaisa,
  verifyEsewaCallbackSignature,
} from './payment-signature.util';
import {
  CompletePaymentResult,
  PaymentWithBooking,
  PaymentsRepository,
} from './payments.repository';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PaymentWithNextAction = PaymentWithBooking & {
  nextAction: PaymentNextActionDto;
};

function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function appendQuery(url: string, params: Record<string, string | undefined>): string {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) parsed.searchParams.set(key, value);
  }
  return parsed.toString();
}

function decodeEsewaCallbackData(raw: string): Record<string, unknown> {
  // Base64 uses '+', which URL decoding turns into spaces if not re-encoded.
  const normalized = raw.replace(/ /g, '+');
  const decoded = Buffer.from(normalized, 'base64').toString('utf8');
  const parsed: unknown = JSON.parse(decoded);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('eSewa callback data is not an object');
  }
  return parsed as Record<string, unknown>;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly apiPublicUrl: string;
  private readonly apiPrefix: string;
  private readonly successRedirectUrl: string;
  private readonly failureRedirectUrl: string;
  private readonly esewaCallbackUrl: string;
  private readonly khaltiCallbackUrl: string;

  constructor(
    private readonly payments: PaymentsRepository,
    private readonly bookings: BookingsRepository,
    private readonly gateway: PaymentGatewayClient,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    config: ConfigService,
  ) {
    this.apiPublicUrl = config
      .get<string>('API_PUBLIC_URL', 'http://localhost:3000')
      .replace(/\/+$/, '');
    this.apiPrefix = config
      .get<string>('API_PREFIX', 'api/v1')
      .replace(/^\/+|\/+$/g, '');
    this.successRedirectUrl = config.getOrThrow<string>(
      'PAYMENT_SUCCESS_REDIRECT_URL',
    );
    this.failureRedirectUrl = config.getOrThrow<string>(
      'PAYMENT_FAILURE_REDIRECT_URL',
    );
    const callbacksBase = `${this.apiPublicUrl}/${this.apiPrefix}/payments/callbacks`;
    this.esewaCallbackUrl = `${callbacksBase}/esewa`;
    this.khaltiCallbackUrl = `${callbacksBase}/khalti`;
  }

  /**
   * Initiates a deposit payment for the customer's PENDING_PAYMENT booking.
   * Amount is always the server-stored deposit; a previous INITIATED attempt
   * is superseded. eSewa returns signed POST form fields; Khalti returns a
   * hosted payment URL obtained via a server-side API call.
   */
  async initiate(
    bookingId: string,
    dto: CreatePaymentDto,
    actor: AuthenticatedUser,
  ): Promise<PaymentWithNextAction> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const booking = await this.payments.findBookingForPayment(bookingId);
    if (
      !booking ||
      (actor.role === Role.CUSTOMER && booking.customerId !== actor.id)
    ) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (booking.status === BookingStatus.CONFIRMED) {
      throw new ConflictException('Booking is already confirmed', {
        errorCode: 'BOOKING_ALREADY_CONFIRMED',
      });
    }
    if (booking.status === BookingStatus.EXPIRED) {
      throw new ConflictException(
        'The payment hold for this booking has expired',
        { errorCode: 'BOOKING_EXPIRED' },
      );
    }
    if (booking.status !== BookingStatus.PENDING_PAYMENT) {
      throw new ConflictException(
        `Booking in status ${booking.status} cannot be paid`,
        { errorCode: 'BOOKING_NOT_PAYABLE' },
      );
    }
    if (
      booking.paymentDueAt &&
      booking.paymentDueAt.getTime() <= now.getTime()
    ) {
      throw new ConflictException(
        'The payment hold for this booking has expired',
        { errorCode: 'BOOKING_EXPIRED' },
      );
    }

    const payment = await this.payments.createInitiated({
      bookingId,
      provider: dto.provider,
      amountPaisa: booking.depositAmountPaisa,
    });

    if (dto.provider === PaymentProvider.ESEWA) {
      const { formUrl, productCode, secretKey } =
        this.gateway.getEsewaFormConfig();
      const fields = buildEsewaFormFields({
        paymentId: payment.id,
        amountPaisa: payment.amountPaisa,
        productCode,
        secretKey,
        successUrl: this.esewaCallbackUrl,
        failureUrl: this.esewaCallbackUrl,
      });
      const updated = await this.payments.attachProviderDetails(payment.id, {
        providerRef: payment.id,
        providerPaymentUrl: formUrl,
        expiresAt: booking.paymentDueAt,
        rawResponse: { formUrl, fields },
      });
      return {
        ...updated,
        nextAction: { method: 'POST', url: formUrl, fields },
      };
    }

    let khalti: KhaltiInitiateResult;
    try {
      khalti = await this.gateway.khaltiInitiate({
        paymentId: payment.id,
        amountPaisa: payment.amountPaisa,
        returnUrl: this.khaltiCallbackUrl,
        websiteUrl: this.apiPublicUrl,
        customer: {
          name: booking.customer?.name ?? booking.guestName ?? 'Guest',
          email: booking.customer?.email ?? booking.guestEmail ?? '',
          phone: booking.customer?.phone ?? booking.guestPhone,
        },
      });
    } catch (error) {
      const message =
        error instanceof PaymentGatewayError
          ? error.message
          : 'Unknown gateway error';
      this.logger.warn(
        `Khalti initiate failed for payment ${payment.id}: ${message}`,
      );
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        'Failed to initiate Khalti payment',
      );
      throw new BadGatewayException(
        'Could not initiate payment with Khalti',
        { errorCode: 'PAYMENT_GATEWAY_ERROR' },
      );
    }

    const updated = await this.payments.attachProviderDetails(payment.id, {
      providerRef: khalti.pidx,
      providerPaymentUrl: khalti.paymentUrl,
      expiresAt: khalti.expiresAt ?? booking.paymentDueAt,
      rawResponse: khalti.raw,
    });
    return {
      ...updated,
      nextAction: { method: 'GET', url: khalti.paymentUrl },
    };
  }

  /**
   * Returns a payment, lazily reconciling INITIATED payments against the
   * gateway status API (for eSewa: status lookup by transaction_uuid; for
   * Khalti: lookup by pidx). Gateway errors leave the payment unchanged.
   */
  async getById(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<PaymentWithBooking> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const payment = await this.payments.findByIdWithBooking(id);
    if (
      !payment ||
      (actor.role === Role.CUSTOMER &&
        payment.booking.customerId !== actor.id)
    ) {
      throw new NotFoundException('Payment not found', {
        errorCode: 'PAYMENT_NOT_FOUND',
      });
    }

    if (payment.status === PaymentStatus.INITIATED) {
      if (payment.provider === PaymentProvider.ESEWA) {
        await this.reconcileEsewa(payment);
      } else {
        await this.reconcileKhalti(payment);
      }
    }

    const latest = await this.payments.findByIdWithBooking(id);
    if (!latest) {
      throw new NotFoundException('Payment not found', {
        errorCode: 'PAYMENT_NOT_FOUND',
      });
    }
    return latest;
  }

  private async reconcileEsewa(payment: PaymentWithBooking): Promise<void> {
    let status: EsewaStatusResult;
    try {
      status = await this.gateway.esewaCheckStatus({
        transactionUuid: payment.id,
        amountPaisa: payment.amountPaisa,
      });
    } catch (error) {
      this.logger.warn(
        `eSewa status check failed for payment ${payment.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return;
    }

    if (
      status.status === 'COMPLETE' &&
      status.transactionUuid === payment.id &&
      status.totalAmountPaisa === payment.amountPaisa
    ) {
      await this.finalizeCompletion(payment, {
        transactionId: status.refId,
        raw: status.raw,
      });
      return;
    }
    if (
      status.status === 'NOT_FOUND' ||
      status.status === 'CANCELED' ||
      status.status === 'FULL_REFUND'
    ) {
      await this.payments.markNotCompleted(
        payment.id,
        status.status === 'NOT_FOUND'
          ? PaymentStatus.EXPIRED
          : PaymentStatus.FAILED,
        `eSewa reported status ${status.status}`,
      );
    }
    // PENDING / AMBIGUOUS / PARTIAL_REFUND: keep INITIATED for future checks.
  }

  private async reconcileKhalti(payment: PaymentWithBooking): Promise<void> {
    if (!payment.providerRef) return;
    let lookup: KhaltiLookupResult;
    try {
      lookup = await this.gateway.khaltiLookup(payment.providerRef);
    } catch (error) {
      this.logger.warn(
        `Khalti lookup failed for payment ${payment.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return;
    }
    if (lookup.pidx !== payment.providerRef) {
      this.logger.warn(
        `Khalti lookup pidx mismatch for payment ${payment.id}`,
      );
      return;
    }

    if (lookup.status === 'Completed') {
      if (lookup.totalAmountPaisa !== payment.amountPaisa) {
        this.logger.warn(
          `Khalti amount mismatch for payment ${payment.id}: expected ${payment.amountPaisa}, got ${String(lookup.totalAmountPaisa)}`,
        );
        return;
      }
      await this.finalizeCompletion(payment, {
        transactionId: lookup.transactionId,
        raw: lookup.raw,
      });
      return;
    }
    if (lookup.status === 'Expired') {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.EXPIRED,
        'Khalti payment link expired',
      );
    } else if (lookup.status === 'User canceled') {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        'Payment cancelled by user',
      );
    } else if (
      lookup.status === 'Refunded' ||
      lookup.status === 'Partially Refunded'
    ) {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        `Khalti reported status ${lookup.status}`,
      );
    }
  }

  /**
   * Completes a gateway-verified payment. Enqueues the confirmation email
   * exactly once, only on the INITIATED -> COMPLETED transition that also
   * confirms the booking.
   */
  private async finalizeCompletion(
    payment: PaymentWithBooking,
    verification: { transactionId: string | null; raw: unknown },
  ): Promise<CompletePaymentResult> {
    const result = await this.payments.completeAndConfirm({
      paymentId: payment.id,
      bookingId: payment.bookingId,
      transactionId: verification.transactionId,
      rawResponse: verification.raw,
      now: new Date(),
    });

    if (result.kind === 'completed') {
      this.realtime.publish({
        type: 'booking.updated',
        branchId: payment.booking.table.branchId,
        date: nptWallClock(payment.booking.startsAt).date,
        bookingId: payment.bookingId,
        tableId: payment.booking.table.id,
      });
      try {
        await this.notifications.enqueueBookingConfirmation(
          payment.bookingId,
        );
        await this.notifications.enqueueBookingReminder(
          payment.bookingId,
          payment.booking.startsAt,
        );
      } catch (error) {
        // The booking is confirmed; surface the queue failure in logs so it
        // can be alerted on without failing the gateway callback.
        this.logger.error(
          `Booking ${payment.bookingId} confirmed but confirmation email could not be enqueued: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return result;
  }

  /**
   * eSewa redirect handler. Success callbacks carry base64 JSON in `data`
   * with an HMAC signature that is verified before completion; failure
   * callbacks (or unverifiable data) are checked through the status API by
   * transaction_uuid, which is our payment id.
   */
  async handleEsewaCallback(
    query: Record<string, unknown>,
  ): Promise<string> {
    const rawData = stringParam(query.data);
    if (rawData) {
      return this.handleEsewaSignedCallback(rawData);
    }

    const transactionUuid = stringParam(query.transaction_uuid);
    if (!transactionUuid || !UUID_PATTERN.test(transactionUuid)) {
      return this.failureRedirect('missing_reference');
    }
    const payment = await this.payments.findByIdWithBooking(transactionUuid);
    if (!payment || payment.provider !== PaymentProvider.ESEWA) {
      return this.failureRedirect('unknown_payment');
    }
    if (payment.status === PaymentStatus.COMPLETED) {
      return this.successRedirect(payment);
    }
    if (payment.status !== PaymentStatus.INITIATED) {
      return this.failureRedirect('payment_not_active', payment);
    }

    let status: EsewaStatusResult;
    try {
      status = await this.gateway.esewaCheckStatus({
        transactionUuid: payment.id,
        amountPaisa: payment.amountPaisa,
      });
    } catch (error) {
      this.logger.warn(
        `eSewa status check failed during callback for payment ${payment.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return this.failureRedirect('gateway_unavailable', payment);
    }

    if (
      status.status === 'COMPLETE' &&
      status.transactionUuid === payment.id &&
      status.totalAmountPaisa === payment.amountPaisa
    ) {
      const result = await this.finalizeCompletion(payment, {
        transactionId: status.refId,
        raw: status.raw,
      });
      return this.redirectForCompletion(result, payment);
    }
    if (
      status.status === 'NOT_FOUND' ||
      status.status === 'CANCELED' ||
      status.status === 'FULL_REFUND'
    ) {
      await this.payments.markNotCompleted(
        payment.id,
        status.status === 'NOT_FOUND'
          ? PaymentStatus.EXPIRED
          : PaymentStatus.FAILED,
        `eSewa reported status ${status.status}`,
      );
      return this.failureRedirect('payment_not_completed', payment);
    }
    return this.failureRedirect('payment_pending', payment);
  }

  private async handleEsewaSignedCallback(rawData: string): Promise<string> {
    let payload: Record<string, unknown>;
    try {
      payload = decodeEsewaCallbackData(rawData);
    } catch {
      return this.failureRedirect('invalid_callback_data');
    }

    const transactionUuid = stringParam(payload.transaction_uuid);
    if (!transactionUuid || !UUID_PATTERN.test(transactionUuid)) {
      return this.failureRedirect('invalid_callback_data');
    }
    const payment = await this.payments.findByIdWithBooking(transactionUuid);
    if (!payment || payment.provider !== PaymentProvider.ESEWA) {
      return this.failureRedirect('unknown_payment');
    }
    if (payment.status === PaymentStatus.COMPLETED) {
      return this.successRedirect(payment);
    }
    if (payment.status !== PaymentStatus.INITIATED) {
      return this.failureRedirect('payment_not_active', payment);
    }

    const { productCode, secretKey } = this.gateway.getEsewaFormConfig();
    const signatureValid = verifyEsewaCallbackSignature(payload, secretKey);
    const payloadAmountPaisa = rupeesToPaisa(payload.total_amount);
    if (
      !signatureValid ||
      payload.product_code !== productCode ||
      payload.transaction_uuid !== payment.id ||
      payloadAmountPaisa !== payment.amountPaisa
    ) {
      this.logger.warn(
        `Rejected eSewa callback for payment ${payment.id}: signatureValid=${signatureValid}`,
      );
      return this.failureRedirect('verification_failed', payment);
    }

    if (payload.status !== 'COMPLETE') {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        `eSewa reported status ${String(payload.status)}`,
      );
      return this.failureRedirect('payment_not_completed', payment);
    }

    const result = await this.finalizeCompletion(payment, {
      transactionId:
        typeof payload.transaction_code === 'string'
          ? payload.transaction_code
          : null,
      raw: payload,
    });
    return this.redirectForCompletion(result, payment);
  }

  /**
   * Khalti redirect handler. Query parameters are never trusted; the payment
   * is verified via the server-side lookup API and only `Completed` with a
   * matching amount confirms the booking.
   */
  async handleKhaltiCallback(query: Record<string, unknown>): Promise<string> {
    const pidx = stringParam(query.pidx);
    if (!pidx) {
      return this.failureRedirect('missing_reference');
    }
    const payment = await this.payments.findByProviderRef(
      PaymentProvider.KHALTI,
      pidx,
    );
    if (!payment) {
      return this.failureRedirect('unknown_payment');
    }
    if (payment.status === PaymentStatus.COMPLETED) {
      return this.successRedirect(payment);
    }
    if (payment.status !== PaymentStatus.INITIATED) {
      return this.failureRedirect('payment_not_active', payment);
    }

    let lookup: KhaltiLookupResult;
    try {
      lookup = await this.gateway.khaltiLookup(pidx);
    } catch (error) {
      this.logger.warn(
        `Khalti lookup failed during callback for payment ${payment.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return this.failureRedirect('gateway_unavailable', payment);
    }

    if (lookup.pidx !== pidx) {
      return this.failureRedirect('verification_failed', payment);
    }
    if (lookup.status === 'Completed') {
      if (lookup.totalAmountPaisa !== payment.amountPaisa) {
        this.logger.warn(
          `Khalti amount mismatch for payment ${payment.id}: expected ${payment.amountPaisa}, got ${String(lookup.totalAmountPaisa)}`,
        );
        return this.failureRedirect('verification_failed', payment);
      }
      const result = await this.finalizeCompletion(payment, {
        transactionId: lookup.transactionId,
        raw: lookup.raw,
      });
      return this.redirectForCompletion(result, payment);
    }
    if (lookup.status === 'Expired') {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.EXPIRED,
        'Khalti payment link expired',
      );
      return this.failureRedirect('payment_expired', payment);
    }
    if (lookup.status === 'User canceled') {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        'Payment cancelled by user',
      );
      return this.failureRedirect('payment_cancelled', payment);
    }
    if (
      lookup.status === 'Refunded' ||
      lookup.status === 'Partially Refunded'
    ) {
      await this.payments.markNotCompleted(
        payment.id,
        PaymentStatus.FAILED,
        `Khalti reported status ${lookup.status}`,
      );
      return this.failureRedirect('payment_not_completed', payment);
    }
    return this.failureRedirect('payment_pending', payment);
  }

  private redirectForCompletion(
    result: CompletePaymentResult,
    payment: PaymentWithBooking,
  ): string {
    if (result.kind === 'completed' || result.kind === 'already_completed') {
      return this.successRedirect(result.payment);
    }
    if (result.kind === 'not_initiated') {
      return this.failureRedirect('payment_not_active', payment);
    }
    return this.failureRedirect(result.reason, result.payment);
  }

  private successRedirect(payment: {
    id: string;
    bookingId: string;
  }): string {
    return appendQuery(this.successRedirectUrl, {
      paymentId: payment.id,
      bookingId: payment.bookingId,
    });
  }

  private failureRedirect(
    reason: string,
    payment?: { id: string; bookingId: string },
  ): string {
    return appendQuery(this.failureRedirectUrl, {
      reason,
      paymentId: payment?.id,
      bookingId: payment?.bookingId,
    });
  }
}
