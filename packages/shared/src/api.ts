import { z } from "zod";

// Schémas partagés pour validation
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  timestamp: z.string().datetime(),
  uptime: z.number(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ErrorResponseSchema = z.object({
  statusCode: z.number(),
  timestamp: z.string().datetime(),
  path: z.string(),
  message: z.union([z.string(), z.array(z.string())]),
  error: z.string().optional(),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
