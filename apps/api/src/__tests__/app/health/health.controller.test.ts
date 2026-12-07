/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { Test } from "@nestjs/testing";
import { HealthController } from "@/health/health.controller";
import { HealthResponseSchema } from "@/common/schemas";

describe("HealthController", () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    controller = module.get(HealthController);
  });

  it("should be defined", () => {
    expect(controller).toBeDefined();
  });

  it("should return health status when calling health()", () => {
    const result = controller.health();

    expect(result).toBeDefined();
    expect(result.status).toBe("up");
    expect(result.timestamp).toBeDefined();
    expect(result.uptime).toBeGreaterThanOrEqual(0);
  });

  it("should validate health response against schema", () => {
    const result = controller.health();
    const validated = HealthResponseSchema.safeParse(result);

    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.status).toBe("up");
      expect(typeof validated.data.timestamp).toBe("string");
      expect(typeof validated.data.uptime).toBe("number");
    }
  });

  it("should have valid timestamp in ISO8601 format", () => {
    const result = controller.health();
    const isoRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

    expect(result.timestamp).toMatch(isoRegex);
  });
});
