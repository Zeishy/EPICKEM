import express from "express";
import pino from "pino";
import type { HealthResponse } from "@epickem/shared";

const app = express();
const logger = pino();

// Middleware
app.use(express.json());

// Logging middleware
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`);
  next();
});

// Health check endpoint
app.get("/health", (req, res) => {
  const response: HealthResponse = {
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  };
  res.status(200).json(response);
});

// OpenAPI/Swagger placeholder
app.get("/docs", (req, res) => {
  res.status(200).json({
    openapi: "3.0.0",
    info: {
      title: "EPICKEM API",
      description: "API de gestion des tournois esport",
      version: "1.0.0",
    },
    servers: [{ url: `http://localhost:${process.env.PORT ?? 3000}` }],
    paths: {
      "/health": {
        get: {
          tags: ["health"],
          summary: "Vérifier la santé de l'API",
          responses: {
            "200": {
              description: "API en bon état",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      status: { type: "string", enum: ["ok"] },
                      timestamp: { type: "string", format: "date-time" },
                      uptime: { type: "number" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
});

// Error handling pour les routes non trouvées
app.use((req, res) => {
  logger.warn(`Endpoint non trouvé: ${req.method} ${req.path}`);
  res.status(404).json({
    statusCode: 404,
    timestamp: new Date().toISOString(),
    path: req.path,
    message: "Endpoint non trouvé",
    error: "NotFound",
  });
});

// Error handling global
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error(err, `Erreur: ${req.method} ${req.path}`);
  res.status(500).json({
    statusCode: 500,
    timestamp: new Date().toISOString(),
    path: req.path,
    message: err.message || "Erreur interne du serveur",
    error: err.name,
  });
});

// Démarrage du serveur
const port = process.env.PORT ?? 3000;
app.listen(port, () => {
  logger.info(`API démarrée sur http://localhost:${port}`);
  logger.info(`Health check: http://localhost:${port}/health`);
  logger.info(`OpenAPI: http://localhost:${port}/docs`);
});
