import { createHmac, timingSafeEqual } from 'node:crypto';

export const ESEWA_INITIATE_SIGNED_FIELDS =
  'total_amount,transaction_uuid,product_code';

/** HMAC-SHA256 base64 signature, as specified by eSewa ePay v2. */
export function esewaHmac(message: string, secretKey: string): string {
  return createHmac('sha256', secretKey).update(message).digest('base64');
}

export function safeCompare(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

export function paisaToRupeesString(paisa: number): string {
  return (paisa / 100).toString();
}

export function rupeesToPaisa(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.round(parsed * 100);
  }
  return null;
}

export interface EsewaFormInput {
  paymentId: string;
  amountPaisa: number;
  productCode: string;
  secretKey: string;
  successUrl: string;
  failureUrl: string;
}

/**
 * Builds the ePay v2 form fields. The signature covers
 * total_amount, transaction_uuid and product_code in that exact order.
 */
export function buildEsewaFormFields(
  input: EsewaFormInput,
): Record<string, string> {
  const totalAmount = paisaToRupeesString(input.amountPaisa);
  const transactionUuid = input.paymentId;
  const signedMessage = `total_amount=${totalAmount},transaction_uuid=${transactionUuid},product_code=${input.productCode}`;

  return {
    amount: totalAmount,
    tax_amount: '0',
    total_amount: totalAmount,
    transaction_uuid: transactionUuid,
    product_code: input.productCode,
    product_service_charge: '0',
    product_delivery_charge: '0',
    success_url: input.successUrl,
    failure_url: input.failureUrl,
    signed_field_names: ESEWA_INITIATE_SIGNED_FIELDS,
    signature: esewaHmac(signedMessage, input.secretKey),
  };
}

const REQUIRED_RESPONSE_FIELDS = [
  'transaction_code',
  'status',
  'total_amount',
  'transaction_uuid',
  'product_code',
] as const;

/**
 * Verifies the `data` payload eSewa appends to success_url (base64 JSON with
 * a `signature` over the fields named in `signed_field_names`). The signed
 * field list must cover all security-relevant fields.
 */
export function verifyEsewaCallbackSignature(
  payload: Record<string, unknown>,
  secretKey: string,
): boolean {
  const signedFieldNames = payload.signed_field_names;
  const signature = payload.signature;
  if (typeof signedFieldNames !== 'string' || typeof signature !== 'string') {
    return false;
  }

  const fields = signedFieldNames
    .split(',')
    .map((field) => field.trim())
    .filter((field) => field.length > 0);
  if (fields.length === 0) return false;
  for (const required of REQUIRED_RESPONSE_FIELDS) {
    if (!fields.includes(required)) return false;
  }

  const message = fields
    .map((field) => {
      const value = payload[field];
      return `${field}=${value === undefined || value === null ? '' : String(value)}`;
    })
    .join(',');
  const expected = esewaHmac(message, secretKey);
  return safeCompare(expected, signature);
}
