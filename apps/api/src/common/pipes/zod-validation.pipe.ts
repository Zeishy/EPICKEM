import { PipeTransform, Injectable, BadRequestException } from "@nestjs/common";
import { ZodSchema } from "zod";

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private schema: ZodSchema) {}

  transform(value: unknown): unknown {
    try {
      return this.schema.parse(value);
    } catch (error: unknown) {
      const errors: string[] = [];
      if (error instanceof Error && "issues" in error) {
        const issues = (error as unknown as { issues: Array<{ path: string[]; message: string }> })
          .issues;
        errors.push(...issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      }
      throw new BadRequestException({
        message: errors.length > 0 ? errors : "Validation failed",
        error: "BadRequest",
      });
    }
  }
}
