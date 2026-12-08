import type { ExceptionFilter, ArgumentsHost } from "@nestjs/common";
import { Catch, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  ErrorResponseSchema,
  ValidationErrorResponseSchema,
  type ValidationErrorDetail,
} from "../schemas/index.js";

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger("AllExceptionsFilter");

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = "Internal server error";
    let errorType = "InternalServerError";
    let errors: ValidationErrorDetail[] | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === "object" && exceptionResponse !== null) {
        const responseObj = exceptionResponse as Record<string, unknown>;

        // Extract message (can be string or array of strings)
        const rawMessage = responseObj.message;
        if (Array.isArray(rawMessage)) {
          message = rawMessage.join(", ");
        } else if (typeof rawMessage === "string") {
          message = rawMessage;
        }

        errorType = (responseObj.error as string) || exception.constructor.name;

        // Extract validation errors if present
        if (Array.isArray(responseObj.errors)) {
          errors = responseObj.errors as Array<{ field: string; code: string; message: string }>;
        }
      } else {
        message = exception.message;
      }

      // For 5xx errors, log the full exception but don't expose internal details to client
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `${exception.message}\n${exception instanceof Error ? exception.stack : ""}`,
          exception instanceof Error ? exception.constructor.name : "Unknown",
        );
        message = "Internal server error";
        errorType = "InternalServerError";
      }
    } else if (exception instanceof Error) {
      this.logger.error(`${exception.message}\n${exception.stack}`, exception.constructor.name);
      message = "Internal server error";
      errorType = exception.constructor.name;
    } else {
      this.logger.error("Unknown error type caught", "AllExceptionsFilter");
      message = "Internal server error";
      errorType = "UnknownError";
    }

    // Build response with or without validation errors
    const errorResponse: Record<string, unknown> = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      error: errorType,
    };

    if (errors) {
      errorResponse.errors = errors;
    }

    // Validate response against appropriate schema
    const schema =
      status === HttpStatus.BAD_REQUEST && errors
        ? ValidationErrorResponseSchema
        : ErrorResponseSchema;
    const validated = schema.safeParse(errorResponse);

    if (!validated.success) {
      this.logger.error(
        `Error response validation failed: ${JSON.stringify(validated.error.issues)}`,
      );
      // Fall back to safe response
      response.status(status).json({
        statusCode: status,
        timestamp: new Date().toISOString(),
        path: request.url,
        message: "Internal server error",
        error: "ResponseValidationFailed",
      });
      return;
    }

    response.status(status).json(validated.data);
  }
}
