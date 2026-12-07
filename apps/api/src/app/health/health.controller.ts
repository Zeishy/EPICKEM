import { Controller, Get } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import type { HealthResponse } from "@epickem/shared";

@ApiTags("health")
@Controller("health")
export class HealthController {
  @Get()
  @ApiOperation({ summary: "Vérifier la santé de l'API" })
  @ApiResponse({
    status: 200,
    description: "API en bon état",
    type: Object,
    schema: {
      type: "object",
      properties: {
        status: { type: "string", example: "ok" },
        timestamp: { type: "string", format: "date-time", example: "2026-12-07T14:21:04.394Z" },
        uptime: { type: "number", example: 2.807 },
      },
      required: ["status", "timestamp", "uptime"],
    },
  })
  health(): HealthResponse {
    return {
      status: "ok",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    };
  }
}
