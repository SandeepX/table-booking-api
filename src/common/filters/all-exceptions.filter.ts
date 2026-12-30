import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Response } from 'express';
import type { AppRequest } from '../interfaces/request-context.interface';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  code?: string;
  message: string | string[];
  path: string;
  timestamp: string;
  requestId?: string;
}

export interface MappedError {
  status: number;
  code: string;
  message: string;
}

/** Collects codes/messages/constraints from nested Prisma / driver-adapter errors. */
function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();

  const visit = (value: unknown, depth: number): void => {
    if (value === null || value === undefined || depth > 6) return;
    if (typeof value === 'string' || typeof value === 'number') {
      parts.push(String(value));
      return;
    }
    if (typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const record = value as Record<string, unknown>;
    for (const key of [
      'code',
      'message',
      'detail',
      'constraint',
      'meta',
      'cause',
      'originalError',
      'driverAdapterError',
    ]) {
      if (key in record) visit(record[key], depth + 1);
    }
  };

  visit(error, 0);
  return parts.join(' | ');
}

/** Maps multer upload errors (for example the 2 MB file size limit). */
export function mapUploadError(error: unknown): MappedError | null {
  const record = error as { name?: string; code?: string } | null;
  if (!record || record.name !== 'MulterError') return null;
  if (record.code === 'LIMIT_FILE_SIZE') {
    return {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      code: 'IMAGE_TOO_LARGE',
      message: 'Image must be 2 MB or smaller',
    };
  }
  return {
    status: HttpStatus.BAD_REQUEST,
    code: 'INVALID_UPLOAD',
    message: 'Image upload failed',
  };
}

/**
 * Maps Prisma / PostgreSQL errors to HTTP responses.
 * Works for both PrismaClientKnownRequestError (P-codes) and raw pg errors
 * surfaced through the driver adapter (SQLSTATE codes).
 */
export function mapDatabaseError(error: unknown): MappedError | null {
  const text = collectErrorText(error);
  if (!text) return null;

  // Exclusion constraint: overlapping booking on the same table.
  if (text.includes('booking_no_overlap') || text.includes('23P01')) {
    return {
      status: HttpStatus.CONFLICT,
      code: 'BOOKING_CONFLICT',
      message: 'The selected table is not available for that time slot',
    };
  }

  // Partial unique index: second COMPLETED payment for the same booking.
  if (text.includes('payment_one_completed_per_booking')) {
    return {
      status: HttpStatus.CONFLICT,
      code: 'PAYMENT_ALREADY_COMPLETED',
      message: 'This booking has already been paid',
    };
  }

  if (
    text.includes('P2002') ||
    text.includes('23505') ||
    text.includes('Unique constraint failed')
  ) {
    return {
      status: HttpStatus.CONFLICT,
      code: 'CONFLICT',
      message: 'A record with these values already exists',
    };
  }

  if (text.includes('P2003') || text.includes('23503')) {
    return {
      status: HttpStatus.CONFLICT,
      code: 'CONFLICT',
      message: 'The operation conflicts with related records',
    };
  }

  if (text.includes('P2025')) {
    return {
      status: HttpStatus.NOT_FOUND,
      code: 'NOT_FOUND',
      message: 'Record not found',
    };
  }

  if (text.includes('23514') || text.includes('check constraint')) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'CONSTRAINT_VIOLATION',
      message: 'The submitted values violate a data constraint',
    };
  }

  if (text.includes('22P02') || text.includes('P2023')) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'INVALID_INPUT',
      message: 'Invalid input syntax',
    };
  }

  return null;
}

const STATUS_ERROR_NAMES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

function statusToErrorName(status: number): string {
  return STATUS_ERROR_NAMES[status] ?? (status >= 500 ? 'Internal Server Error' : 'Error');
}

/**
 * Catches every exception and returns one consistent JSON envelope.
 * Never leaks stack traces or database internals to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<AppRequest>();
    const res = ctx.getResponse<Response>();

    const body = this.buildBody(exception, req);

    if (body.statusCode >= 500) {
      const stack = exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
      this.logger.error(
        `${req.method} ${req.originalUrl} -> ${body.statusCode} [${body.requestId ?? '-'}] ${stack}`,
      );
    } else {
      const message = Array.isArray(body.message) ? body.message.join('; ') : body.message;
      this.logger.warn(
        `${req.method} ${req.originalUrl} -> ${body.statusCode} [${body.requestId ?? '-'}] ${message}`,
      );
    }

    httpAdapter.reply(res, body, body.statusCode);
  }

  private buildBody(exception: unknown, req: AppRequest): ErrorResponseBody {
    const base = {
      path: req.originalUrl ?? req.url ?? '',
      timestamp: new Date().toISOString(),
      requestId: req.requestId,
    };

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const response = exception.getResponse();
      let message: string | string[] = exception.message;
      let error = statusToErrorName(statusCode);
      let code: string | undefined;

      if (typeof response === 'string') {
        message = response;
      } else if (response && typeof response === 'object') {
        const record = response as Record<string, unknown>;
        if (typeof record.message === 'string' || Array.isArray(record.message)) {
          message = record.message as string | string[];
        }
        if (typeof record.error === 'string') {
          error = record.error;
        }
        if (typeof record.errorCode === 'string') {
          code = record.errorCode;
        } else if (typeof record.code === 'string') {
          code = record.code;
        }
      }

      if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE && !code) {
        code = 'IMAGE_TOO_LARGE';
        message = 'Image must be 2 MB or smaller';
      }

      return { statusCode, error, code, message, ...base };
    }

    const uploadError = mapUploadError(exception);
    if (uploadError) {
      return {
        statusCode: uploadError.status,
        error: statusToErrorName(uploadError.status),
        code: uploadError.code,
        message: uploadError.message,
        ...base,
      };
    }

    const mapped = mapDatabaseError(exception);
    if (mapped) {
      return {
        statusCode: mapped.status,
        error: statusToErrorName(mapped.status),
        code: mapped.code,
        message: mapped.message,
        ...base,
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      ...base,
    };
  }
}
