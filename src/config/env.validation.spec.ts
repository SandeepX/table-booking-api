import { envSchema } from './env.validation';

const validEnv = {
  DATABASE_URL: 'postgresql://booking:booking@localhost:5433/booking?schema=public',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  ESEWA_SECRET_KEY: 'esewa-test-secret',
  KHALTI_SECRET_KEY: 'khalti-test-secret',
  S3_ACCESS_KEY: 'test-access-key',
  S3_SECRET_KEY: 'test-secret-key',
};

describe('envSchema', () => {
  it('accepts a minimal valid environment and applies defaults', () => {
    const result = envSchema.parse(validEnv);

    expect(result.NODE_ENV).toBe('development');
    expect(result.PORT).toBe(3000);
    expect(result.API_PREFIX).toBe('api/v1');
    expect(result.DEPOSIT_PER_SEAT_PAISA).toBe(50000);
    expect(result.BOOKING_HOLD_MINUTES).toBe(15);
    expect(result.SWAGGER_ENABLED).toBe(true);
    expect(result.MAIL_TRANSPORT).toBe('smtp');
  });

  it('coerces numeric and boolean values from strings', () => {
    const result = envSchema.parse({
      ...validEnv,
      PORT: '4000',
      SWAGGER_ENABLED: 'false',
      DEPOSIT_PER_SEAT_PAISA: '100000',
      MAIL_SECURE: 'true',
    });

    expect(result.PORT).toBe(4000);
    expect(result.SWAGGER_ENABLED).toBe(false);
    expect(result.DEPOSIT_PER_SEAT_PAISA).toBe(100000);
    expect(result.MAIL_SECURE).toBe(true);
  });

  it('rejects a JWT secret shorter than 32 characters', () => {
    const result = envSchema.safeParse({ ...validEnv, JWT_ACCESS_SECRET: 'too-short' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('at least 32 characters');
    }
  });

  it('rejects a deposit that is not a whole number of rupees', () => {
    const result = envSchema.safeParse({ ...validEnv, DEPOSIT_PER_SEAT_PAISA: '150' });
    expect(result.success).toBe(false);
  });

  it('requires the database url and payment secrets', () => {
    const { DATABASE_URL: _db, ...withoutDb } = validEnv;
    const { KHALTI_SECRET_KEY: _khalti, ...withoutKhalti } = validEnv;

    expect(envSchema.safeParse(withoutDb).success).toBe(false);
    expect(envSchema.safeParse(withoutKhalti).success).toBe(false);
  });
});
