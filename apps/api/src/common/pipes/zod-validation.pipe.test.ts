/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call */
import { describe, it, expect } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { ZodValidationPipe } from "./zod-validation.pipe.js";

describe("ZodValidationPipe", () => {
  it("should pass valid data through", () => {
    const schema = z.object({
      name: z.string(),
      age: z.number().min(0),
    });

    const pipe = new ZodValidationPipe(schema);
    const data = { name: "John", age: 30 };

    const result = pipe.transform(data, { type: "body" } as any);

    expect(result).toEqual(data);
  });

  it("should throw BadRequestException on invalid data", () => {
    const schema = z.object({
      email: z.string().email(),
      age: z.number().min(18),
    });

    const pipe = new ZodValidationPipe(schema);
    const invalidData = { email: "invalid-email", age: 15 };

    expect(() => pipe.transform(invalidData, { type: "body" } as any)).toThrow(BadRequestException);
  });

  it("should include validation details in error", () => {
    const schema = z.object({
      email: z.string().email("Invalid email"),
      age: z.number().min(18, "Must be at least 18"),
    });

    const pipe = new ZodValidationPipe(schema);
    const invalidData = { email: "invalid-email", age: 15 };

    try {
      pipe.transform(invalidData, { type: "body" } as any);
      expect.fail("Should have thrown");
    } catch (error) {
      if (error instanceof BadRequestException) {
        const response = error.getResponse() as any;
        expect(response.message).toBe("Validation failed");
        expect(response.error).toBe("BadRequest");
        expect(response.errors).toBeInstanceOf(Array);
        expect(response.errors.length).toBe(2);

        const emailError = response.errors.find((e: any) => e.field === "email");
        expect(emailError).toBeDefined();
        expect(emailError.code).toBe("invalid_format");
        expect(emailError.message).toBe("Invalid email");

        const ageError = response.errors.find((e: any) => e.field === "age");
        expect(ageError).toBeDefined();
        expect(ageError.code).toBe("too_small");
        expect(ageError.message).toBe("Must be at least 18");
      } else {
        expect.fail("Error should be BadRequestException");
      }
    }
  });

  it("should handle nested object validation errors", () => {
    const schema = z.object({
      user: z.object({
        name: z.string().min(1),
        email: z.string().email(),
      }),
    });

    const pipe = new ZodValidationPipe(schema);
    const invalidData = { user: { name: "", email: "not-an-email" } };

    try {
      pipe.transform(invalidData, { type: "body" } as any);
      expect.fail("Should have thrown");
    } catch (error) {
      if (error instanceof BadRequestException) {
        const response = error.getResponse() as any;
        const errors = response.errors as any[];

        // Should include errors with dotted field paths
        expect(errors.some((e) => e.field.includes("user"))).toBeTruthy();
      } else {
        expect.fail("Error should be BadRequestException");
      }
    }
  });

  it("should handle root-level array validation", () => {
    const schema = z.array(z.number());

    const pipe = new ZodValidationPipe(schema);
    const invalidData = [1, "not-a-number", 3];

    try {
      pipe.transform(invalidData, { type: "body" } as any);
      expect.fail("Should have thrown");
    } catch (error) {
      if (error instanceof BadRequestException) {
        const response = error.getResponse() as any;
        expect(response.errors).toBeInstanceOf(Array);
        expect(response.errors[0].field).toBe("1"); // Index-based path
      } else {
        expect.fail("Error should be BadRequestException");
      }
    }
  });
});
