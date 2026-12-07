import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { tap, catchError } from "rxjs/operators";
import { throwError } from "rxjs";
import type { Logger } from "pino";

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(private readonly pinoLogger: Logger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ method?: string; url?: string }>();
    const { method = "UNKNOWN", url = "/" } = request;
    const start = Date.now();

    return next.handle().pipe(
      tap((data: unknown) => {
        const duration = Date.now() - start;
        this.pinoLogger.info(
          { method, url, duration, status: 200 },
          `${method} ${url} - ${duration}ms`,
        );
        return data;
      }),
      catchError((exception: unknown) => {
        const duration = Date.now() - start;
        let status = HttpStatus.INTERNAL_SERVER_ERROR;

        if (exception instanceof HttpException) {
          status = exception.getStatus();
        }

        if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
          this.pinoLogger.error(
            { method, url, duration, status, exception },
            `${method} ${url} - ${status} - ${duration}ms`,
          );
        } else {
          this.pinoLogger.info(
            { method, url, duration, status },
            `${method} ${url} - ${status} - ${duration}ms`,
          );
        }

        return throwError(() => exception);
      }),
    );
  }
}
