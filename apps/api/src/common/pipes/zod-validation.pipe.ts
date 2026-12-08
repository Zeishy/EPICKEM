import { Injectable, BadRequestException } from "@nestjs/common";
import type { PipeTransform, ArgumentMetadata } from "@nestjs/common";
import type { ZodSchema } from "zod";

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodSchema) {}

  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.join(".") || "root",
        message: issue.message,
        code: issue.code,
      }));
      throw new BadRequestException({
        message: "Validation failed",
        error: "BadRequest",
        errors,
      });
    }

    return result.data;
  }
}
