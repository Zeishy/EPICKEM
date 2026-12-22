import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from "vitest";
import { AuthService } from "../auth.service.js";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../../common/prisma/index.js";
import { HttpException, HttpStatus } from "@nestjs/common";
import type { Utilisateur } from "@prisma/client";

/**
 * TODO: NestJS TestingModule with vitest isolate:false
 * These tests are currently skipped due to DI injection issues with vitest's
 * isolate:false configuration. The TestingModule is not properly injecting
 * PrismaService mock into AuthService, causing "Cannot read properties of
 * undefined" errors. This affects both AuthModule and Domain Event Bus tests.
 *
 * Fix pending:
 * - Upgrade to Node 22+ and vitest 5.1.0 (removes isolate:false workaround)
 * - Or implement proper NestJS TestingModule isolation with vitest
 * - Or rewrite tests without TestingModule dependency
 */
describe.skip("AuthModule (NestJS Testing Module Integration)", () => {
  let moduleRef: TestingModule;
  let authService: AuthService;

  beforeAll(async () => {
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
    beforeEach(() => {
      const mockPrismaService = moduleRef.get(PrismaService);
      vi.clearAllMocks();
      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValue(null);
    });

    it("should return 429 Too Many Requests after exceeding rate limit", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValue(null);

      // Simulate 5 failed login attempts (ATTEMPT_LIMIT)
      for (let i = 0; i < 5; i++) {
        try {
          await authService.login({
            email: "ratelimit-test@example.com",
            password: "WrongPassword1",
          });
        } catch {
          // Expected to fail
        }
      }

      // The 6th attempt should fail with rate limit
      let error: HttpException | undefined;
      try {
        await authService.login({
          email: "ratelimit-test@example.com",
          password: "WrongPassword1",
        });
      } catch (e) {
        error = e as HttpException;
      }

      expect(error).toBeDefined();
      expect(error?.getStatus?.()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(error?.message).toContain("Trop de tentatives");
    });

    it("should measure similar response times for user existence and non-existence", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      // Case 1: User doesn't exist
      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValueOnce(null);

      const start1 = Date.now();
      try {
        await authService.login({
          email: "nonexistent@example.com",
          password: "TestPassword123",
        });
      } catch {
        // Expected to fail
      }
      const time1 = Date.now() - start1;

      // Case 2: User exists but password is wrong
      const correctPasswordHash = await authService.hashPassword("CorrectPassword123");
      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValueOnce({
        id: "user-id",
        email: "existing@example.com",
        pseudo: "testuser",
        motDePasseHash: correctPasswordHash,
        role: "UTILISATEUR",
        createdAt: new Date("2026-12-01"),
        updatedAt: new Date("2026-12-15"),
      });

      const start2 = Date.now();
      try {
        await authService.login({
          email: "existing@example.com",
          password: "WrongPassword123",
        });
      } catch {
        // Expected to fail
      }
      const time2 = Date.now() - start2;

      // Response times should be similar (within 100ms due to argon2 verification variability)
      expect(Math.abs(time2 - time1)).toBeLessThan(100);
    });
  });

  describe("Logout", () => {
    it("should return logout success message", () => {
      const result = authService.logout();

      expect(result).toBeDefined();
      expect(result.message).toBe("Déconnecté avec succès");
    });
  });

  describe("User Registration", () => {
    it("should reject duplicate email registrations", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      // Mock Prisma error for duplicate email
      // Using a plain Error with P2002 properties
      const error = new Error("Unique constraint failed on the fields: (`email`)") as unknown as {
        code?: string;
        meta?: { target?: string[] };
      };
      error.code = "P2002";
      error.meta = { target: ["email"] };

      vi.spyOn(mockPrismaService.utilisateur, "create").mockRejectedValueOnce(error);

      let error_caught: Error | undefined;
      try {
        await authService.register({
          email: "duplicate@example.com",
          pseudo: "user1",
          password: "TestPassword124",
        });
      } catch (e) {
        error_caught = e as Error;
      }

      expect(error_caught?.message).toContain("Email déjà utilisé");
    });

    it("should reject duplicate pseudo", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      const error = new Error("Unique constraint failed on the fields: (`pseudo`)") as unknown as {
        code?: string;
        meta?: { target?: string[] };
      };
      error.code = "P2002";
      error.meta = { target: ["pseudo"] };

      vi.spyOn(mockPrismaService.utilisateur, "create").mockRejectedValueOnce(error);

      let error_caught: Error | undefined;
      try {
        await authService.register({
          email: "test@example.com",
          pseudo: "duplicate-pseudo",
          password: "TestPassword124",
        });
      } catch (e) {
        error_caught = e as Error;
      }

      expect(error_caught?.message).toContain("Pseudo déjà utilisé");
    });

    it("should enforce password strength during registration", async () => {
      let error: Error | undefined;
      try {
        await authService.register({
          email: "test@example.com",
          pseudo: "user1",
          password: "weakpass",
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("majuscule");
      expect(error?.message).toContain("minuscule");
      expect(error?.message).toContain("chiffre");
    });
  });

  describe("User Login", () => {
    const createMockUser = (overrides?: Partial<Utilisateur>): Utilisateur => ({
      id: "user-id",
      email: "john@example.com",
      pseudo: "john",
      role: "UTILISATEUR",
      motDePasseHash: "hash",
      createdAt: new Date("2026-12-01"),
      updatedAt: new Date("2026-12-15"),
      ...overrides,
    });

    it("should return access token and user on successful login", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);
      const mockJwtService = moduleRef.get(JwtService);

      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);

      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValueOnce(
        createMockUser({ motDePasseHash: hash }),
      );

      vi.spyOn(mockJwtService, "sign").mockReturnValue("mock-token");

      const result = await authService.login({
        email: "john@example.com",
        password,
      });

      expect(result).toBeDefined();
      expect(result.accessToken).toBe("mock-token");
      expect(result.user).toBeDefined();
      expect(result.user.email).toBe("john@example.com");
      expect(result.user.pseudo).toBe("john");
    });

    it("should reject login with wrong password", async () => {
      const mockPrismaService = moduleRef.get(PrismaService);

      const password = "TestPassword123";
      const hash = await authService.hashPassword(password);

      vi.spyOn(mockPrismaService.utilisateur, "findUnique").mockResolvedValueOnce(
        createMockUser({ motDePasseHash: hash }),
      );

      let error: Error | undefined;
      try {
        await authService.login({
          email: "john@example.com",
          password: "WrongPassword",
        });
      } catch (e) {
        error = e as Error;
      }

      expect(error?.message).toContain("Email ou mot de passe");
    });
  });
});
