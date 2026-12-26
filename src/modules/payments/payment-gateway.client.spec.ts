import { ConfigService } from '@nestjs/config';
import {
  PaymentGatewayClient,
  PaymentGatewayError,
} from './payment-gateway.client';

const configValues: Record<string, string> = {
  ESEWA_PRODUCT_CODE: 'EPAYTEST',
  ESEWA_SECRET_KEY: '8gBm/:&EnhH.1/q',
  ESEWA_FORM_URL: 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
  ESEWA_STATUS_URL:
    'https://rc-epay.esewa.com.np/api/epay/transaction/status/',
  KHALTI_BASE_URL: 'https://dev.khalti.com/api/v2/',
  KHALTI_SECRET_KEY: 'live_secret_test',
};

function makeConfig(): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in configValues ? configValues[key] : fallback,
    ),
    getOrThrow: jest.fn((key: string) => {
      if (key in configValues) return configValues[key];
      throw new Error(`missing ${key}`);
    }),
  } as unknown as ConfigService;
}

function jsonResponse(
  body: unknown,
  status = 200,
): { ok: boolean; status: number; text: () => Promise<string> } {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

describe('PaymentGatewayClient', () => {
  const client = new PaymentGatewayClient(makeConfig());
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('exposes eSewa form config', () => {
    expect(client.getEsewaFormConfig()).toEqual({
      formUrl: 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
      productCode: 'EPAYTEST',
      secretKey: '8gBm/:&EnhH.1/q',
    });
  });

  describe('esewaCheckStatus', () => {
    it('queries the status URL with product_code, total_amount and transaction_uuid', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          product_code: 'EPAYTEST',
          transaction_uuid: 'pay-1',
          total_amount: 1500.0,
          status: 'COMPLETE',
          ref_id: '0001TS9',
        }),
      );

      const result = await client.esewaCheckStatus({
        transactionUuid: 'pay-1',
        amountPaisa: 150_000,
      });

      expect(result).toEqual({
        status: 'COMPLETE',
        refId: '0001TS9',
        transactionUuid: 'pay-1',
        totalAmountPaisa: 150_000,
        raw: expect.any(Object),
      });
      const [url] = fetchMock.mock.calls[0];
      const parsed = new URL(String(url));
      expect(parsed.origin + parsed.pathname).toBe(
        'https://rc-epay.esewa.com.np/api/epay/transaction/status/',
      );
      expect(parsed.searchParams.get('product_code')).toBe('EPAYTEST');
      expect(parsed.searchParams.get('total_amount')).toBe('1500');
      expect(parsed.searchParams.get('transaction_uuid')).toBe('pay-1');
      expect(fetchMock.mock.calls[0][1]).toMatchObject({
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
    });

    it('throws PaymentGatewayError on eSewa service errors, HTTP errors and network failures', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ code: 0, error_message: 'Service is currently unavailable' }),
      );
      await expect(
        client.esewaCheckStatus({ transactionUuid: 'pay-1', amountPaisa: 1000 }),
      ).rejects.toBeInstanceOf(PaymentGatewayError);

      fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
      await expect(
        client.esewaCheckStatus({ transactionUuid: 'pay-1', amountPaisa: 1000 }),
      ).rejects.toThrow('HTTP 500');

      fetchMock.mockResolvedValueOnce(jsonResponse('<html>bad gateway</html>', 200));
      await expect(
        client.esewaCheckStatus({ transactionUuid: 'pay-1', amountPaisa: 1000 }),
      ).rejects.toThrow('non-JSON');

      fetchMock.mockRejectedValueOnce(new Error('socket hang up'));
      await expect(
        client.esewaCheckStatus({ transactionUuid: 'pay-1', amountPaisa: 1000 }),
      ).rejects.toThrow('socket hang up');
    });
  });

  describe('khaltiInitiate', () => {
    it('posts the documented payload with Key authorization and parses the response', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          pidx: 'bZQLD9wRVWo4CdESSfuSsB',
          payment_url: 'https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB',
          expires_at: '2027-01-01T12:00:00.000+05:45',
          expires_in: 1800,
        }),
      );

      const result = await client.khaltiInitiate({
        paymentId: 'pay-2',
        amountPaisa: 100_000,
        returnUrl: 'http://localhost:3000/api/v1/payments/callbacks/khalti',
        websiteUrl: 'http://localhost:3000',
        customer: {
          name: 'Test Customer',
          email: 'customer@example.com',
          phone: '9800000000',
        },
      });

      expect(result.pidx).toBe('bZQLD9wRVWo4CdESSfuSsB');
      expect(result.paymentUrl).toBe(
        'https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB',
      );
      expect(result.expiresAt?.toISOString()).toBe('2027-01-01T06:15:00.000Z');

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://dev.khalti.com/api/v2/epayment/initiate/');
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({
        Authorization: 'Key live_secret_test',
        'Content-Type': 'application/json',
      });
      expect(JSON.parse(init.body)).toEqual({
        return_url: 'http://localhost:3000/api/v1/payments/callbacks/khalti',
        website_url: 'http://localhost:3000',
        amount: 100_000,
        purchase_order_id: 'pay-2',
        purchase_order_name: 'Table booking deposit',
        customer_info: {
          name: 'Test Customer',
          email: 'customer@example.com',
          phone: '9800000000',
        },
      });
    });

    it('supports numeric expires_at epoch seconds and falls back to expires_in', async () => {
      const futureSeconds = Math.floor(Date.now() / 1000) + 1200;
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          pidx: 'p1',
          payment_url: 'https://pay/p1',
          expires_at: futureSeconds,
        }),
      );
      const numeric = await client.khaltiInitiate({
        paymentId: 'pay-1',
        amountPaisa: 50_000,
        returnUrl: 'http://cb',
        websiteUrl: 'http://web',
        customer: { name: 'A', email: 'a@example.com' },
      });
      expect(numeric.expiresAt?.getTime()).toBe(futureSeconds * 1000);

      fetchMock.mockResolvedValueOnce(
        jsonResponse({ pidx: 'p2', payment_url: 'https://pay/p2', expires_in: 60 }),
      );
      const before = Date.now();
      const fromExpiresIn = await client.khaltiInitiate({
        paymentId: 'pay-2',
        amountPaisa: 50_000,
        returnUrl: 'http://cb',
        websiteUrl: 'http://web',
        customer: { name: 'A', email: 'a@example.com' },
      });
      expect(fromExpiresIn.expiresAt?.getTime()).toBeGreaterThanOrEqual(
        before + 59_000,
      );
    });

    it('throws when Khalti rejects the request', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { detail: 'Invalid token.', status_code: 401 },
          401,
        ),
      );
      await expect(
        client.khaltiInitiate({
          paymentId: 'pay-1',
          amountPaisa: 50_000,
          returnUrl: 'http://cb',
          websiteUrl: 'http://web',
          customer: { name: 'A', email: 'a@example.com' },
        }),
      ).rejects.toThrow('Khalti initiate failed: Invalid token.');
    });
  });

  describe('khaltiLookup', () => {
    it('parses Completed and Expired lookup responses', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          pidx: 'p1',
          total_amount: 100_000,
          status: 'Completed',
          transaction_id: 'TX-1',
          fee: 0,
          refunded: false,
        }),
      );
      const completed = await client.khaltiLookup('p1');
      expect(completed).toMatchObject({
        pidx: 'p1',
        status: 'Completed',
        totalAmountPaisa: 100_000,
        transactionId: 'TX-1',
      });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://dev.khalti.com/api/v2/epayment/lookup/');
      expect(JSON.parse(init.body)).toEqual({ pidx: 'p1' });
      expect(init.headers.Authorization).toBe('Key live_secret_test');

      // Expired transaction may come back as a 400 with a status body.
      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          { pidx: 'p2', total_amount: 100_000, status: 'Expired' },
          400,
        ),
      );
      const expired = await client.khaltiLookup('p2');
      expect(expired.status).toBe('Expired');
      expect(expired.transactionId).toBeNull();
    });

    it('throws when lookup fails without a transaction status', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ detail: 'Not found.', error_key: 'validation_error' }, 400),
      );
      await expect(client.khaltiLookup('missing')).rejects.toThrow(
        'Khalti lookup failed: Not found.',
      );
    });
  });
});
