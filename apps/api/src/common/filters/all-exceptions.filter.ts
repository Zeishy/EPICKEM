import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import pino from 'pino';

interface ErrorResponse {
  statusCode: number;
  timestamp: string;
  path: string;
  message: string | string[];
  error: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);
  private readonly pinoLogger = pino(
    process.env.NODE_ENV === 'production'
      ? undefined
      : { transport: { target: 'pino-pretty' } },
  );

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Une erreur interne s\'est produite';
    let errorType = 'InternalServerError';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const errorObj = exceptionResponse as Record<string, unknown>;
        message = (typeof errorObj.message === 'string' || Array.isArray(errorObj.message)
          ? errorObj.message
          : exception.message) || message;
        errorType = (typeof errorObj.error === 'string' ? errorObj.error : exception.name);
      } else {
        message = exception.message || message;
        errorType = exception.name;
      }
    } else if (exception instanceof Error) {
      message = exception.message;
      errorType = exception.name;
      this.pinoLogger.error(exception, 'Exception non gérée');
    }

    // Masquer les détails des erreurs 5xx
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      message = 'Une erreur interne s\'est produite';
    }

    const errorResponse: ErrorResponse = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      error: errorType,
    };

    this.logger.error(
      `${request.method} ${request.url} - ${status} - ${errorType}`,
      exception instanceof Error ? exception : undefined,
    );

    response.status(status).json(errorResponse);
  }
}
