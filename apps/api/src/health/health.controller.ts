import { Controller, Get, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiOperation, ApiResponse } from "@nestjs/swagger";
import { HealthResponseSchema } from "../common/schemas/index.js";

@Controller("health")
export class HealthController {
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Health check endpoint" })
  @ApiResponse({
    status: 200,
    description: "API is healthy",
    schema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["up", "degraded", "down"],
          example: "up",
        },
        timestamp: {
          type: "string",
          format: "date-time",
          example: "2025-07-12T21:37:00.000Z",
        },
        uptime: {
          type: "number",
          example: 12345.678,
          description: "Uptime in milliseconds",
        },
      },
      required: ["status", "timestamp", "uptime"],
    },
  })
  @ApiResponse({
    status: 503,
    description: "API is degraded or down",
  })
  health() {
    const uptime = process.uptime() * 1000;
    const response = {
      status: "up" as const,
      timestamp: new Date().toISOString(),
      uptime,
    };

    const validated = HealthResponseSchema.safeParse(response);
    if (!validated.success) {
      throw new Error("Health response validation failed");
    }

    return validated.data;
  }
}
