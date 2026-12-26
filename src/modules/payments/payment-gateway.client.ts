import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  paisaToRupeesString,
  rupeesToPaisa,
} from './payment-signature.util';

export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    readonly provider: 'ESEWA' | 'KHALTI',
  ) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}

export interface EsewaStatusResult {
  status: string;
  refId: string | null;
  transactionUuid: string | null;
  totalAmountPaisa: number | null;
  raw: unknown;
}

export interface KhaltiInitiateInput {
  paymentId: string;
  amountPaisa: number;
  returnUrl: string;
  websiteUrl: string;
  customer: { name: string; email: string; phone?: string | null };
}

export interface KhaltiInitiateResult {
  pidx: string;
  paymentUrl: string;
  expiresAt: Date | null;
  raw: unknown;
}

export interface KhaltiLookupResult {
  pidx: string;
  status: string;
  totalAmountPaisa: number | null;
  transactionId: string | null;
  raw: unknown;
}

const GATEWAY_TIMEOUT_MS = 10_000;

function parseExpiresAt(body: Record<string, unknown>): Date | null {
  const rawExpiresAt = body.expires_at;
  if (typeof rawExpiresAt === 'string') {
    const parsed = new Date(rawExpiresAt);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof rawExpiresAt === 'number' && Number.isFinite(rawExpiresAt)) {
    // Older Khalti responses returned epoch seconds; tolerate both shapes.
    const millis = rawExpiresAt > 10_000_000_000 ? rawExpiresAt : rawExpiresAt * 1000;
    const parsed = new Date(millis);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const expiresIn = body.expires_in;
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn)) {
    return new Date(Date.now() + expiresIn * 1000);
  }
  return null;
}

/**
 * Thin HTTP client for eSewa ePay v2 and Khalti KPG-2 sandbox APIs.
 * All gateway calls happen server-side; clients only ever receive the
 * gateway's hosted payment URL / signed form fields.
 */
@Injectable()
export class PaymentGatewayClient {
  constructor(private readonly config: ConfigService) {}

  private get productCode(): string {
    return this.config.get<string>('ESEWA_PRODUCT_CODE', 'EPAYTEST');
  }

  private get esewaSecret(): string {
    return this.config.getOrThrow<string>('ESEWA_SECRET_KEY');
  }

  private get esewaStatusUrl(): string {
    return this.config.getOrThrow<string>('ESEWA_STATUS_URL');
  }

  private get esewaFormUrl(): string {
    return this.config.getOrThrow<string>('ESEWA_FORM_URL');
  }

  private get khaltiBaseUrl(): string {
    return this.config
      .getOrThrow<string>('KHALTI_BASE_URL')
      .replace(/\/+$/, '');
  }

  private get khaltiSecret(): string {
    return this.config.getOrThrow<string>('KHALTI_SECRET_KEY');
  }

  getEsewaFormConfig(): {
    formUrl: string;
    productCode: string;
    secretKey: string;
  } {
    return {
      formUrl: this.esewaFormUrl,
      productCode: this.productCode,
      secretKey: this.esewaSecret,
    };
  }

  /**
   * Server-side eSewa transaction status enquiry. Per eSewa docs the status
   * endpoint has no signature; passing the exact total_amount also doubles as
   * an amount check (a wrong amount returns NOT_FOUND).
   */
  async esewaCheckStatus(params: {
    transactionUuid: string;
    amountPaisa: number;
  }): Promise<EsewaStatusResult> {
    let url: URL;
    try {
      url = new URL(this.esewaStatusUrl);
    } catch {
      throw new PaymentGatewayError(
        'Invalid ESEWA_STATUS_URL configuration',
        'ESEWA',
      );
    }
    url.searchParams.set('product_code', this.productCode);
    url.searchParams.set(
      'total_amount',
      paisaToRupeesString(params.amountPaisa),
    );
    url.searchParams.set('transaction_uuid', params.transactionUuid);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PaymentGatewayError(
        `eSewa status request failed: ${error instanceof Error ? error.message : 'network error'}`,
        'ESEWA',
      );
    }

    const body = await this.parseJson(response, 'ESEWA');
    if (
      typeof body.status !== 'string' ||
      typeof body.error_message === 'string' ||
      !response.ok
    ) {
      throw new PaymentGatewayError(
        `eSewa status check failed: ${typeof body.error_message === 'string' ? body.error_message : `HTTP ${response.status}`}`,
        'ESEWA',
      );
    }

    return {
      status: body.status,
      refId: typeof body.ref_id === 'string' ? body.ref_id : null,
      transactionUuid:
        typeof body.transaction_uuid === 'string'
          ? body.transaction_uuid
          : null,
      totalAmountPaisa: rupeesToPaisa(body.total_amount),
      raw: body,
    };
  }

  private async postKhalti(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await fetch(`${this.khaltiBaseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Key ${this.khaltiSecret}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PaymentGatewayError(
        `Khalti request failed: ${error instanceof Error ? error.message : 'network error'}`,
        'KHALTI',
      );
    }
    const body = await this.parseJson(response, 'KHALTI');
    return { status: response.status, body };
  }

  private async parseJson(
    response: Response,
    provider: 'ESEWA' | 'KHALTI',
  ): Promise<Record<string, unknown>> {
    const text = await response.text();
    if (!text) return {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      throw new Error('unexpected JSON payload');
    } catch {
      throw new PaymentGatewayError(
        `${provider === 'ESEWA' ? 'eSewa' : 'Khalti'} returned a non-JSON response (HTTP ${response.status})`,
        provider,
      );
    }
  }

  async khaltiInitiate(
    input: KhaltiInitiateInput,
  ): Promise<KhaltiInitiateResult> {
    const { status, body } = await this.postKhalti('/epayment/initiate/', {
      return_url: input.returnUrl,
      website_url: input.websiteUrl,
      amount: input.amountPaisa,
      purchase_order_id: input.paymentId,
      purchase_order_name: 'Table booking deposit',
      customer_info: {
        name: input.customer.name,
        email: input.customer.email,
        ...(input.customer.phone ? { phone: input.customer.phone } : {}),
      },
    });

    if (
      status >= 200 &&
      status < 300 &&
      typeof body.pidx === 'string' &&
      typeof body.payment_url === 'string'
    ) {
      return {
        pidx: body.pidx,
        paymentUrl: body.payment_url,
        expiresAt: parseExpiresAt(body),
        raw: body,
      };
    }

    const detail =
      typeof body.detail === 'string'
        ? body.detail
        : typeof body.error_key === 'string'
          ? body.error_key
          : `HTTP ${status}`;
    throw new PaymentGatewayError(
      `Khalti initiate failed: ${detail}`,
      'KHALTI',
    );
  }

  async khaltiLookup(pidx: string): Promise<KhaltiLookupResult> {
    const { status, body } = await this.postKhalti('/epayment/lookup/', {
      pidx,
    });

    // Khalti's lookup endpoint returns a JSON status for known transactions
    // even for expired/canceled ones; those must be treated as non-success.
    if (typeof body.status !== 'string') {
      const detail =
        typeof body.detail === 'string' ? body.detail : `HTTP ${status}`;
      throw new PaymentGatewayError(`Khalti lookup failed: ${detail}`, 'KHALTI');
    }

    return {
      pidx: typeof body.pidx === 'string' ? body.pidx : pidx,
      status: body.status,
      totalAmountPaisa:
        typeof body.total_amount === 'number'
          ? body.total_amount
          : typeof body.total_amount === 'string'
            ? rupeesToPaisa(body.total_amount)
            : null,
      transactionId:
        typeof body.transaction_id === 'string' ? body.transaction_id : null,
      raw: body,
    };
  }
}
