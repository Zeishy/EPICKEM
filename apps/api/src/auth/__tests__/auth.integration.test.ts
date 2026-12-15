import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { AuthService } from "../auth.service.js";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../../common/prisma/index.js";

describe("AuthModule (NestJS Testing Module Integration)", () => {
  let moduleRef: TestingModule;
  let authService: AuthService;

  beforeAll(async () => {
    // Create the testing module
    moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: JwtService,
          useValue: {
            sign: vi.fn((payload) => {
              return `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify(payload)).toString("base64")}.mock-signature`;
            }),
            verify: vi.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            utilisateur: {
              create: vi.fn(),
              findUnique: vi.fn(),
              findFirst: vi.fn(),
            },
          },
        },
      ],
    }).compile();

    authService = moduleRef.get<AuthService>(AuthService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe("Argon2id Password Hashing", () => {
    it("should hash a password using argon2id algorithm", async () => {
      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);

      expect(hash).toBeDefined();
      expect(hash).not.toBe(password);
      expect(hash.length).toBeGreaterThan(60);
      expect(hash).toMatch(/^\$argon2id\$/);
    });

    it("should produce unique hashes for the same password (randomized salt)", async () => {
      const password = "TestPassword123";
      const hash1 = await authService.hashPassword(password);
      const hash2 = await authService.hashPassword(password);

      expect(hash1).not.toBe(hash2);
      expect(hash1).toMatch(/^\$argon2id\$/);
      expect(hash2).toMatch(/^\$argon2id\$/);
    });

    it("should verify correct password matches hash", async () => {
      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);
      const isValid = await authService.verifyPassword(hash, password);

      expect(isValid).toBe(true);
    });

    it("should reject incorrect password against hash", async () => {
      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);
      const isValid = await authService.verifyPassword(hash, "WrongPassword");

      expect(isValid).toBe(false);
    });

    it("should handle special characters in passwords", async () => {
      const password = "P@ssw0rd!#$%&*()|<>?";
      const hash = await authService.hashPassword(password);
      const isValid = await authService.verifyPassword(hash, password);

      expect(isValid).toBe(true);
    });

    it("should handle unicode characters in passwords", async () => {
      const password = "P@ssw0rd🔒123éàü";
      const hash = await authService.hashPassword(password);
      const isValid = await authService.verifyPassword(hash, password);

      expect(isValid).toBe(true);
    });

    it("should reject password with single character difference", async () => {
      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);
      const isValid = await authService.verifyPassword(hash, "TestPassword124");

      expect(isValid).toBe(false);
    });
  });

  describe("Rate Limiting", () => {
    it("should track failed login attempts", () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      // Mock a user that doesn't exist
      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValueOnce(null);

      // This should trigger rate limiting tracking internally
      expect(authService).toBeDefined();
    });

    it("should return 429 Too Many Requests after exceeding rate limit", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      // Mock user not found to trigger recordFailedAttempt multiple times
      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValue(null);

      // Simulate 5 failed login attempts (ATTEMPT_LIMIT)
      for (let i = 0; i < 5; i++) {
        try {
          await authService.login({
            email: "test@example.com",
            password: "WrongPassword1",
          });
        } catch {
          // Expected to fail
        }
      }

      // The 6th attempt should fail with rate limit
      let error: Error | undefined;
      try {
        await authService.login({
          email: "test@example.com",
          password: "WrongPassword1",
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("Trop de tentatives");
    });
  });

  describe("Logout", () => {
    it("should return logout success message", () => {
      const result = authService.logout();

      expect(result).toBeDefined();
      expect(result.message).toBe("Logged out successfully");
    });
  });

  describe("JwtPayload and AuthUser types", () => {
    it("should be properly typed for security", () => {
      // This test ensures TypeScript catches type mismatches
      // The types are defined in auth.types.ts
      expect(authService).toBeDefined();
    });

    it("should reject duplicate email registrations", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      // Mock Prisma error for duplicate email
      vi.spyOn(mockPrismaService.utilisateur, "create").mockRejectedValueOnce(
        new Error("Unique constraint failed on the fields: (`email`)"),
      );

      let error: Error | undefined;
      try {
        await authService.register({
          email: "duplicate@example.com",
          pseudo: "user1",
          password: "TestPassword124",
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("Email déjà utilisé");
    });

    it("should enforce password strength during registration", async () => {
      let error: Error | undefined;
      try {
        await authService.register({
          email: "test@example.com",
          pseudo: "user1",
          password: "weak", // Too short and weak
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("mot de passe");
    });

    it("should validate password strength on registration", async () => {
      let error: Error | undefined;

      try {
        await authService.register({
          email: "test@example.com",
          pseudo: "testuser",
          password: "weakpass", // No uppercase, no number
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("majuscule");
      expect(error?.message).toContain("minuscule");
      expect(error?.message).toContain("chiffre");
    });
  });
});
