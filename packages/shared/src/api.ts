import { z } from "zod";

/**
 * Réponse du health check endpoint.
 * Contient l'état du service, l'horodatage ISO 8601 et le temps de fonctionnement.
 */
export const HealthResponseSchema = z.object({
  status: z.enum(["up", "degraded", "down"]),
  timestamp: z.string().datetime(),
  uptime: z.number().min(0),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * Réponse d'erreur normalisée.
 * Utilisée par le global exception filter pour tous les erreurs HTTP.
 */
export const ErrorResponseSchema = z.object({
  statusCode: z.number().int().min(100).max(599),
  timestamp: z.string().datetime(),
  path: z.string(),
  message: z.string(),
  error: z.string().optional(),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
