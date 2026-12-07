import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import pino from 'pino';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(LoggingInterceptor.name);
  private readonly pinoLogger = pino(
    process.env.NODE_ENV === 'production'
      ? undefined
      : { transport: { target: 'pino-pretty' } },
  );

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ method?: string; url?: string }>();
    const { method = 'UNKNOWN', url = '/' } = request;
    const start = Date.now();

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - start;
        this.pinoLogger.info(
          `${method} ${url} - ${duration}ms`,
        );
      }),
    );
  }
}
