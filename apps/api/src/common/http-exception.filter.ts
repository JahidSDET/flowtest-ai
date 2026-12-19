import {
  ArgumentsHost,
  Logger,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ErrorResponse } from '@flowtest/contracts';

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
  502: 'RECORDER_UNAVAILABLE',
};

/** Turns every error into the shared { error: { code, message, requestId } } format. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const message =
      exception instanceof HttpException && (status < 500 || status === 502)
        ? exception.message
        : 'Something went wrong on our side. Try again, and contact your administrator if it continues.';
    // The person sees a plain message; the administrator needs the real cause in the logs.
    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.url} failed: ${exception instanceof Error ? exception.stack : String(exception)}`,
      );
    }
    const body: ErrorResponse = {
      error: {
        code: CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR'),
        message,
        requestId: String(req.id ?? '') || undefined,
      },
    };
    res.status(status).json(body);
  }
}
