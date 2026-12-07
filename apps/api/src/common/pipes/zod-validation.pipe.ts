import { Injectable, BadRequestException } from "@nestjs/common";
import type { PipeTransform, ArgumentMetadata } from "@nestjs/common";
import type { ZodSchema } from "zod";

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodSchema) {}

  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      const errors = (
        result.error as unknown as {
          issues: Array<{ path: string[]; message: string; code: string }>;
        }
      ).issues.map((issue) => ({
        path: issue.path.join(".") || "root",
        message: issue.message,
        code: issue.code,
      }));
      throw new BadRequestException({
        message: "Validation failed",
        errors,
      });
    }

    return result.data;
  }
}
