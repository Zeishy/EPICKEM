import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../common/prisma/index.js";
import * as argon2 from "argon2";
import type { RegisterInput, LoginInput } from "./auth.schemas.js";
import type { JwtPayload, AuthUser } from "./auth.types.js";

type PrismaUser = {
  id: string;
  email: string;
  pseudo: string;
  motDePasseHash: string;
  role: "ADMIN" | "UTILISATEUR";
};

@Injectable()
export class AuthService {
  // Store failed login attempts: email -> { count: number, timestamp: number }
  private readonly loginAttempts = new Map<string, { count: number; timestamp: number }>();
  private readonly ATTEMPT_LIMIT = 5;
  private readonly ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Hash a password using argon2id
   * @param password - Plain text password
   * @returns Hashed password
   */
  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
    });
  }

  /**
   * Verify a password against its hash
   * @param hash - Stored hash
   * @param password - Plain text password to verify
   * @returns true if password matches, false otherwise
   */
  async verifyPassword(hash: string, password: string): Promise<boolean> {
    return argon2.verify(hash, password);
  }

  /**
   * Register a new user
   * @param registerData - Registration data
   * @returns User data (without password hash)
   * @throws ConflictException if email or pseudo already in use
   */
  async register(registerData: RegisterInput): Promise<AuthUser> {
    const { pseudo, email, password } = registerData;

    // Validate password strength before DB operations
    this.validatePassword(password);

    // Hash password
    const motDePasseHash = await this.hashPassword(password);

    try {
      // Create user - will throw P2002 if email or pseudo already exist
      const user = (await (
        this.prisma.utilisateur as unknown as {
          create: (data: unknown) => Promise<PrismaUser>;
        }
      ).create({
        data: {
          pseudo,
          email: email.toLowerCase(),
          motDePasseHash,
          role: "UTILISATEUR",
        },
      })) satisfies PrismaUser;

      return this.sanitizeUser(user);
    } catch (error) {
      // Handle Prisma unique constraint violation (P2002)
      if (error instanceof Error && error.message.includes("Unique constraint failed")) {
        const isEmailError = error.message.includes("email");
        const isPseudoError = error.message.includes("pseudo");

        if (isEmailError) {
          throw new ConflictException("Email déjà utilisé");
        }
        if (isPseudoError) {
          throw new ConflictException("Pseudo déjà utilisé");
        }
      }

      // Re-throw other errors
      throw error;
    }
  }

  /**
   * Login a user
   * @param loginData - Login credentials
   * @returns Access token and user data
   */
  async login(loginData: LoginInput): Promise<{ accessToken: string; user: AuthUser }> {
    const { email, password } = loginData;
    const normalizedEmail = email.toLowerCase();

    // Check rate limiting
    this.checkRateLimit(normalizedEmail);

    // Find user
    const user = (await (
      this.prisma.utilisateur as unknown as {
        findUnique: (where: unknown) => Promise<PrismaUser | null>;
      }
    ).findUnique({
      where: { email: normalizedEmail },
    })) satisfies PrismaUser | null;

    // Verify password - even if user doesn't exist
    // This prevents timing attacks that reveal if an email is registered
    let isValid = false;
    if (user) {
      isValid = await this.verifyPassword(user.motDePasseHash, password);
    } else {
      // Fake verification with a dummy hash to consume time
      // Use same time as real verification regardless of user existence
      await this.verifyPassword(
        "$argon2id$v=19$m=19456,t=2,p=1$invalid$invalidinvalidinvalidinvalidinv",
        password,
      ).catch(() => {
        // Silently ignore error
      });
    }

    if (!user || !isValid) {
      this.recordFailedAttempt(normalizedEmail);
      throw new UnauthorizedException("Email ou mot de passe incorrect");
    }

    // Clear failed attempts on successful login
    this.loginAttempts.delete(normalizedEmail);

    // Generate JWT
    const accessToken = this.jwtService.sign({
      sub: user.id,
      email: user.email,
      pseudo: user.pseudo,
      role: user.role,
    } as JwtPayload);

    return {
      accessToken,
      user: this.sanitizeUser(user),
    };
  }

  /**
   * Logout a user (invalidate token - handled by client)
   * Note: Stateless JWT means logout is handled client-side
   */
  logout(): { message: string } {
    return { message: "Logged out successfully" };
  }

  /**
   * Validate a JWT token and return user data
   * @param token - JWT token
   * @returns Decoded token payload
   */
  validateToken(token: string): JwtPayload {
    return this.jwtService.verify(token);
  }

  /**
   * Check if email is under rate limit
   * @param email - User email
   * @throws HttpException with 429 status if rate limit exceeded
   */
  private checkRateLimit(email: string): void {
    const attempt = this.loginAttempts.get(email);

    if (!attempt) {
      return;
    }

    const now = Date.now();
    const timeSinceFirstAttempt = now - attempt.timestamp;

    // Reset if window expired
    if (timeSinceFirstAttempt > this.ATTEMPT_WINDOW_MS) {
      this.loginAttempts.delete(email);
      return;
    }

    // Check if limit exceeded
    if (attempt.count >= this.ATTEMPT_LIMIT) {
      const remainingMs = this.ATTEMPT_WINDOW_MS - timeSinceFirstAttempt;
      const remainingSeconds = Math.ceil(remainingMs / 1000);
      throw new HttpException(
        `Trop de tentatives. Réessayez dans ${remainingSeconds}s`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Record a failed login attempt for rate limiting
   * @param email - User email
   */
  private recordFailedAttempt(email: string): void {
    const attempt = this.loginAttempts.get(email);

    if (!attempt) {
      this.loginAttempts.set(email, { count: 1, timestamp: Date.now() });
    } else {
      const now = Date.now();
      const timeSinceFirstAttempt = now - attempt.timestamp;

      // Reset if window expired
      if (timeSinceFirstAttempt > this.ATTEMPT_WINDOW_MS) {
        this.loginAttempts.set(email, { count: 1, timestamp: now });
      } else {
        attempt.count++;
      }
    }
  }

  /**
   * Validate password strength
   * @param password - Password to validate
   * @throws BadRequestException if password is too weak
   */
  private validatePassword(password: string): void {
    // Minimum 8 characters (enforced by DTO)
    // Should have at least one uppercase, lowercase, number
    const hasUppercase = /[A-Z]/.test(password);
    const hasLowercase = /[a-z]/.test(password);
    const hasNumber = /\d/.test(password);

    if (!hasUppercase || !hasLowercase || !hasNumber) {
      throw new BadRequestException(
        "Le mot de passe doit contenir au moins une majuscule, une minuscule et un chiffre",
      );
    }
  }

  /**
   * Remove sensitive data from user object
   * @param user - User object with password hash
   * @returns User object without password hash
   */
  private sanitizeUser(user: PrismaUser): AuthUser {
    return {
      id: user.id,
      email: user.email,
      pseudo: user.pseudo,
      role: user.role,
    };
  }
}
