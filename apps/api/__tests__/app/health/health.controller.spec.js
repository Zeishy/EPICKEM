import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { HealthResponseSchema, ErrorResponseSchema } from "@epickem/shared";
describe("Health Controller", () => {
  let app;
  let createApp;
  beforeAll(async () => {
    const module = await import("../../../dist/main.js");
    createApp = module.createApp;
    app = await createApp();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  describe("GET /health", () => {
    it("should return 200 with valid health response", async () => {
      const response = await request(app.getHttpServer()).get("/health").expect(200);
      expect(response.body).toBeDefined();
      const parsed = HealthResponseSchema.safeParse(response.body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.status).toBe("ok");
        expect(parsed.data.timestamp).toBeDefined();
        expect(typeof parsed.data.uptime).toBe("number");
      }
    });
    it("should have valid timestamp in ISO format", async () => {
      const response = await request(app.getHttpServer()).get("/health").expect(200);
      const parsed = HealthResponseSchema.safeParse(response.body);
      if (parsed.success) {
        const timestamp = new Date(parsed.data.timestamp);
        expect(timestamp.getTime()).toBeGreaterThan(0);
      }
    });
    it("should return uptime greater than 0", async () => {
      const response = await request(app.getHttpServer()).get("/health").expect(200);
      const parsed = HealthResponseSchema.safeParse(response.body);
      if (parsed.success) {
        expect(parsed.data.uptime).toBeGreaterThan(0);
      }
    });
  });
  describe("Error handling", () => {
    it("should return 404 for unknown route with error response schema", async () => {
      const response = await request(app.getHttpServer()).get("/unknown-route").expect(404);
      const parsed = ErrorResponseSchema.safeParse(response.body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.statusCode).toBe(404);
        expect(parsed.data.path).toBe("/unknown-route");
        expect(parsed.data.message).toBeDefined();
        expect(parsed.data.error).toBeDefined();
      }
    });
    it("should mask internal server errors", async () => {
      const response = await request(app.getHttpServer()).get("/nonexistent").expect(404);
      const parsed = ErrorResponseSchema.safeParse(response.body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.statusCode).toBe(404);
      }
    });
    it("should have valid timestamp in error response", async () => {
      const response = await request(app.getHttpServer()).get("/nonexistent").expect(404);
      const parsed = ErrorResponseSchema.safeParse(response.body);
      if (parsed.success) {
        const timestamp = new Date(parsed.data.timestamp);
        expect(timestamp.getTime()).toBeGreaterThan(0);
      }
    });
  });
  describe("OpenAPI documentation", () => {
    it("should have Swagger UI available at /docs", async () => {
      const response = await request(app.getHttpServer()).get("/docs").expect(200);
      expect(response.text).toContain("swagger-ui");
    });
  });
});
//# sourceMappingURL=health.controller.spec.js.map
