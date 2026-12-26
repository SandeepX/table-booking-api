import {
  ESEWA_INITIATE_SIGNED_FIELDS,
  buildEsewaFormFields,
  esewaHmac,
  paisaToRupeesString,
  rupeesToPaisa,
  safeCompare,
  verifyEsewaCallbackSignature,
} from './payment-signature.util';

const SECRET = '8gBm/:&EnhH.1/q';
const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';

describe('payment-signature.util', () => {
  it('converts paisa to rupees strings and back', () => {
    expect(paisaToRupeesString(150_000)).toBe('1500');
    expect(paisaToRupeesString(12_345)).toBe('123.45');
    expect(rupeesToPaisa('1500')).toBe(150_000);
    expect(rupeesToPaisa('1500.0')).toBe(150_000);
    expect(rupeesToPaisa(100)).toBe(10_000);
    expect(rupeesToPaisa('abc')).toBeNull();
    expect(rupeesToPaisa(null)).toBeNull();
    expect(rupeesToPaisa(undefined)).toBeNull();
  });

  it('builds eSewa ePay v2 form fields with the documented signature', () => {
    const fields = buildEsewaFormFields({
      paymentId: PAYMENT_ID,
      amountPaisa: 150_000,
      productCode: 'EPAYTEST',
      secretKey: SECRET,
      successUrl: 'http://localhost:3000/cb/success',
      failureUrl: 'http://localhost:3000/cb/success',
    });

    expect(fields).toEqual({
      amount: '1500',
      tax_amount: '0',
      total_amount: '1500',
      transaction_uuid: PAYMENT_ID,
      product_code: 'EPAYTEST',
      product_service_charge: '0',
      product_delivery_charge: '0',
      success_url: 'http://localhost:3000/cb/success',
      failure_url: 'http://localhost:3000/cb/success',
      signed_field_names: ESEWA_INITIATE_SIGNED_FIELDS,
      signature: 'X/b5CIxzmDD2cdT0ubKlQCtP1+A6ser0SmGAR9YicQs=',
    });
    expect(ESEWA_INITIATE_SIGNED_FIELDS).toBe(
      'total_amount,transaction_uuid,product_code',
    );
    expect(fields.signature).toBe(
      esewaHmac(
        `total_amount=1500,transaction_uuid=${PAYMENT_ID},product_code=EPAYTEST`,
        SECRET,
      ),
    );
  });

  it('verifies a valid eSewa callback signature', () => {
    const payload: Record<string, unknown> = {
      transaction_code: 'TX-001',
      status: 'COMPLETE',
      total_amount: '1500.0',
      transaction_uuid: PAYMENT_ID,
      product_code: 'EPAYTEST',
      signed_field_names:
        'transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names',
    };
    const message =
      'transaction_code=TX-001,status=COMPLETE,total_amount=1500.0,' +
      `transaction_uuid=${PAYMENT_ID},product_code=EPAYTEST,` +
      'signed_field_names=transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names';
    payload.signature = esewaHmac(message, SECRET);

    expect(verifyEsewaCallbackSignature(payload, SECRET)).toBe(true);

    // Tampering with an unsigned or signed field invalidates the signature.
    expect(
      verifyEsewaCallbackSignature({ ...payload, total_amount: '1.0' }, SECRET),
    ).toBe(false);
    expect(
      verifyEsewaCallbackSignature(
        { ...payload, transaction_uuid: '22222222-2222-4222-8222-222222222222' },
        SECRET,
      ),
    ).toBe(false);
    expect(verifyEsewaCallbackSignature(payload, 'wrong-secret')).toBe(false);
  });

  it('requires security-relevant fields to be covered by signed_field_names', () => {
    const payload: Record<string, unknown> = {
      transaction_code: 'TX-001',
      status: 'COMPLETE',
      total_amount: '1500',
      transaction_uuid: PAYMENT_ID,
      product_code: 'EPAYTEST',
      signed_field_names: 'status,total_amount,transaction_uuid,signed_field_names',
    };
    payload.signature = esewaHmac(
      `status=COMPLETE,total_amount=1500,transaction_uuid=${PAYMENT_ID},signed_field_names=status,total_amount,transaction_uuid,signed_field_names`,
      SECRET,
    );
    expect(verifyEsewaCallbackSignature(payload, SECRET)).toBe(false);

    expect(
      verifyEsewaCallbackSignature(
        { ...payload, signed_field_names: undefined, signature: undefined },
        SECRET,
      ),
    ).toBe(false);
    expect(
      verifyEsewaCallbackSignature({ ...payload, signature: 'short' }, SECRET),
    ).toBe(false);
  });

  it('safeCompare does not throw on different lengths', () => {
    expect(safeCompare('abc', 'abc')).toBe(true);
    expect(safeCompare('abc', 'abd')).toBe(false);
    expect(safeCompare('abc', 'abcd')).toBe(false);
  });
});
