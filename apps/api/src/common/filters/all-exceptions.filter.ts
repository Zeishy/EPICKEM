import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from "@nestjs/common";
import { Request, Response } from "express";
import type { Logger } from "pino";
import { ErrorResponseSchema } from "@epickem/shared";

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly pinoLogger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = "Une erreur interne s'est produite";
    let errorType = "InternalServerError";

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === "object" && exceptionResponse !== null) {
        const errorObj = exceptionResponse as Record<string, unknown>;
        message =
          (typeof errorObj.message === "string" || Array.isArray(errorObj.message)
            ? errorObj.message
            : exception.message) || message;

        if (status < HttpStatus.INTERNAL_SERVER_ERROR) {
          errorType = typeof errorObj.error === "string" ? errorObj.error : exception.name;
        }
      } else {
        message = exception.message || message;
        if (status < HttpStatus.INTERNAL_SERVER_ERROR) {
          errorType = exception.name;
        }
      }
    } else if (exception instanceof Error) {
      this.pinoLogger.error(exception, "Exception non gérée");
    }

    // Masquer les détails des erreurs 5xx
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      message = "Une erreur interne s'est produite";
      errorType = "InternalServerError";
      this.pinoLogger.error(
        { exception, path: request.url, method: request.method },
        "Erreur serveur",
      );
    }

    const errorResponse = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      error: errorType,
    };

    // Valider que la réponse est conforme au schéma
    try {
      ErrorResponseSchema.parse(errorResponse);
    } catch (validateError: unknown) {
      this.pinoLogger.error(
        { error: errorResponse, validateError },
        "ErrorResponse ne respecte pas le schéma",
      );
    }

    response.status(status).json(errorResponse);
  }
}
