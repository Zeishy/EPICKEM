import { z } from "zod";

export const HealthResponseSchema = z.object({
  status: z.enum(["up", "degraded", "down"]),
  timestamp: z.string().datetime(),
  uptime: z.number(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ErrorResponseSchema = z.object({
  statusCode: z.number(),
  timestamp: z.string().datetime(),
  path: z.string(),
  message: z.string(),
  error: z.string(),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
