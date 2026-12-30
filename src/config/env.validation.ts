import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value === '' || value === undefined ? undefined : value));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_PREFIX: z.string().min(1).default('api/v1'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  SWAGGER_ENABLED: booleanString.default(true),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_PASSWORD: optionalString,
  REDIS_DB: z.coerce.number().int().min(0).default(0),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  GOOGLE_CLIENT_ID: z.string().min(1, 'GOOGLE_CLIENT_ID is required'),
  ENFORCE_EMAIL_VERIFICATION: booleanString.default(false),
  FRONTEND_URL: z.url().default('http://localhost:5173'),

  REMINDER_HOURS_BEFORE: z.coerce.number().int().min(1).max(48).default(2),

  DEPOSIT_PER_SEAT_PAISA: z.coerce
    .number()
    .int()
    .min(100)
    .refine((value) => value % 100 === 0, {
      message: 'DEPOSIT_PER_SEAT_PAISA must be a multiple of 100 (whole rupees)',
    })
    .default(50000),
  BOOKING_HOLD_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  MAX_BOOKING_DURATION_MINUTES: z.coerce.number().int().min(30).max(720).default(240),
  MAX_ADVANCE_BOOKING_DAYS: z.coerce.number().int().min(1).max(365).default(60),
  REFUND_CUTOFF_HOURS: z.coerce.number().int().min(0).max(720).default(24),
  NO_SHOW_GRACE_MINUTES: z.coerce.number().int().min(0).max(720).default(30),
  NO_SHOW_FLAG_THRESHOLD: z.coerce.number().int().min(1).max(20).default(2),
  NO_SHOW_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3_600_000)
    .default(60_000),

  API_PUBLIC_URL: z.url().default('http://localhost:3000'),
  PAYMENT_SUCCESS_REDIRECT_URL: z
    .url()
    .default('http://localhost:5173/payment/result?status=success'),
  PAYMENT_FAILURE_REDIRECT_URL: z
    .url()
    .default('http://localhost:5173/payment/result?status=failed'),

  ESEWA_PRODUCT_CODE: z.string().min(1).default('EPAYTEST'),
  ESEWA_SECRET_KEY: z.string().min(1),
  ESEWA_FORM_URL: z
    .url()
    .default('https://rc-epay.esewa.com.np/api/epay/main/v2/form'),
  ESEWA_STATUS_URL: z
    .url()
    .default('https://rc.esewa.com.np/api/epay/transaction/status/'),

  KHALTI_BASE_URL: z.url().default('https://dev.khalti.com/api/v2'),
  KHALTI_SECRET_KEY: z.string().min(1),

  MAIL_TRANSPORT: z.enum(['smtp', 'json']).default('smtp'),
  MAIL_HOST: z.string().min(1).default('localhost'),
  MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  MAIL_SECURE: booleanString.default(false),
  MAIL_USER: optionalString,
  MAIL_PASSWORD: optionalString,
  MAIL_FROM: z.string().min(1).default('Table Booking <no-reply@tablebooking.local>'),

  SMS_TRANSPORT: z.enum(['sent', 'log']).default('log'),
  SENT_API_KEY: optionalString,
  SENT_PROJECT_ID: optionalString,

  // S3-compatible image storage (MinIO in development). S3_ENDPOINT is used
  // by the API inside the Docker network; S3_PUBLIC_URL is the browser-facing
  // base URL for public image links.
  S3_ENDPOINT: z.url().default('http://localhost:9000'),
  S3_PUBLIC_URL: z.url().default('http://localhost:9000'),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1, 'S3_ACCESS_KEY is required'),
  S3_SECRET_KEY: z.string().min(1, 'S3_SECRET_KEY is required'),
  S3_BUCKET: z.string().min(1).default('menu-images'),
  S3_FORCE_PATH_STYLE: booleanString.default(true),

  THROTTLE_TTL_MS: z.coerce.number().int().min(1000).default(60000),
  THROTTLE_LIMIT: z.coerce.number().int().min(1).default(100),
});

export type Env = z.infer<typeof envSchema>;
