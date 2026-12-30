import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from '../interfaces/request-context.interface';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function requestIdMiddleware(
  req: AppRequest,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.header('x-request-id');
  const requestId =
    incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  next();
}
