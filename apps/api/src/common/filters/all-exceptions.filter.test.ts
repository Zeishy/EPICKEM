/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { HttpException, HttpStatus, BadRequestException } from "@nestjs/common";
import { AllExceptionsFilter } from "./all-exceptions.filter.js";
import type { ValidationErrorDetail } from "../schemas/index.js";

describe("AllExceptionsFilter", () => {
  let filter: AllExceptionsFilter;
  let mockResponse: any;
  let mockRequest: any;
  let mockHost: any;

  beforeEach(() => {
    filter = new AllExceptionsFilter();

    mockResponse = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    mockRequest = {
      url: "/test",
    };

    mockHost = {
      switchToHttp: vi.fn().mockReturnValue({
        getResponse: vi.fn().mockReturnValue(mockResponse),
        getRequest: vi.fn().mockReturnValue(mockRequest),
      }),
    };
  });

  it("should handle HttpException with custom message", () => {
    const exception = new BadRequestException("Invalid input");

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        message: "Invalid input",
        error: "Bad Request",
        path: "/test",
      }),
    );
  });

  it("should handle validation errors with error details", () => {
    const errors: ValidationErrorDetail[] = [
      { field: "email", code: "invalid_string", message: "Invalid email" },
      { field: "age", code: "too_small", message: "Must be at least 18" },
    ];

    const exception = new BadRequestException({
      message: "Validation failed",
      error: "BadRequest",
      errors,
    });

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        message: "Validation failed",
        error: "BadRequest",
        errors,
        path: "/test",
      }),
    );
  });

  it("should handle message as array", () => {
    const exception = new BadRequestException({
      message: ["error 1", "error 2"],
      error: "BadRequest",
    });

    filter.catch(exception, mockHost);

    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "error 1, error 2",
      }),
    );
  });

  it("should mask internal error details for 500 errors", () => {
    const error = new Error("Database connection failed");
    const exception = new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: "Internal server error",
        error: "InternalServerError",
      }),
    );
  });

  it("should handle non-HTTP Error instances", () => {
    const error = new Error("Something went wrong");

    filter.catch(error, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: "Internal server error",
        error: "InternalServerError",
      }),
    );
  });

  it("should not expose error class names for non-HTTP errors", () => {
    class PrismaClientKnownRequestError extends Error {}
    const error = new PrismaClientKnownRequestError("Record not found");

    filter.catch(error, mockHost);

    const jsonCall = mockResponse.json.mock.calls[0][0];
    expect(jsonCall.error).not.toBe("PrismaClientKnownRequestError");
    expect(jsonCall.error).toBe("InternalServerError");
  });
});
