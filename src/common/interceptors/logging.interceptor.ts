import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';
import type { AppRequest } from '../interfaces/request-context.interface';

/**
 * Logs one structured line per HTTP request: method, path, status, duration,
 * user id (when authenticated) and request id.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<AppRequest>();
    const res = http.getResponse<Response>();
    const startedAt = process.hrtime.bigint();

    return next.handle().pipe(
      tap({
        next: () => this.log(req, res.statusCode, startedAt),
        error: (error: unknown) => {
          const status =
            typeof (error as { getStatus?: () => number })?.getStatus ===
            'function'
              ? (error as { getStatus: () => number }).getStatus()
              : 500;
          this.log(req, status, startedAt);
        },
      }),
    );
  }

  private log(req: AppRequest, status: number, startedAt: bigint): void {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const userId = req.user?.id ?? 'anonymous';
    this.logger.log(
      `${req.method} ${req.originalUrl} ${status} ${durationMs.toFixed(1)}ms user=${userId} requestId=${req.requestId ?? '-'}`,
    );
  }
}
