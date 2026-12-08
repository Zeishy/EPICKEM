import type { NestInterceptor, ExecutionContext, CallHandler } from "@nestjs/common";
import { Injectable, Logger } from "@nestjs/common";
import { Observable } from "rxjs";
import { tap, catchError } from "rxjs/operators";
import type { Request, Response } from "express";
import { throwError } from "rxjs";

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger("HTTP");

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const startTime = Date.now();

    const { method, url, ip } = request;

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - startTime;
        const statusCode = response.statusCode;
        this.logger.log(`${method} ${url} ${statusCode} ${duration}ms - ${ip}`);
      }),
      catchError((error: unknown) => {
        const duration = Date.now() - startTime;
        const statusCode = response.statusCode || 500;
        this.logger.error(`${method} ${url} ${statusCode} ${duration}ms - ${ip}`);
        return throwError(() => error);
      }),
    );
  }
}
