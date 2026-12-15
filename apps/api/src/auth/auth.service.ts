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
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";

type PrismaUser = {
  id: string;
  email: string;
  pseudo: string;
  motDePasseHash: string;
  role: "ADMIN" | "UTILISATEUR";
};

@Injectable()
export class AuthService {
  // Stockage des tentatives échouées : email -> { count: nombre, timestamp: ms }
  private readonly loginAttempts = new Map<string, { count: number; timestamp: number }>();
  private readonly ATTEMPT_LIMIT = 5;
  private readonly ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
  private readonly CLEANUP_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

  // Hash factice pour prévention des attaques par timing, généré une fois au démarrage
  private dummyHash: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {
    void this.initializeDummyHash();
    this.startCleanupInterval();
  }

  /**
   * Initialiser un hash factice pour la prévention des attaques par timing
   * Cela garantit que les tentatives de connexion échouées prennent le même temps
   * que l'utilisateur existe ou non.
   */
  private async initializeDummyHash(): Promise<void> {
    try {
      this.dummyHash = await argon2.hash("dummy-password-for-timing-attack-prevention");
    } catch (error) {
      console.error(
        "Échec de l'initialisation du hash factice pour la prévention des attaques par timing",
        error,
      );
      // Ne pas bloquer le démarrage, mais log l'erreur
    }
  }

  /**
   * Démarrer un intervalle de nettoyage pour supprimer les entrées expirées
   * Cela prévient la croissance infinie de la Map
   */
  private startCleanupInterval(): void {
    setInterval(() => {
      this.cleanupExpiredAttempts();
    }, this.CLEANUP_INTERVAL_MS);
  }

  /**
   * Nettoyer les tentatives échouées expirées
   * Supprime les entrées qui ne sont plus dans la fenêtre de limitation
   */
  private cleanupExpiredAttempts(): void {
    const now = Date.now();
    for (const [email, attempt] of this.loginAttempts.entries()) {
      const timeSinceFirstAttempt = now - attempt.timestamp;
      if (timeSinceFirstAttempt > this.ATTEMPT_WINDOW_MS) {
        this.loginAttempts.delete(email);
      }
    }
  }

  /**
   * Hacher un mot de passe avec argon2id
   * @param password - Mot de passe en clair
   * @returns Mot de passe haché
   */
  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
    });
  }

  /**
   * Vérifier un mot de passe contre son hash
   * @param hash - Hash stocké
   * @param password - Mot de passe en clair à vérifier
   * @returns true si le mot de passe correspond, false sinon
   */
  async verifyPassword(hash: string, password: string): Promise<boolean> {
    return argon2.verify(hash, password);
  }

  /**
   * Enregistrer un nouvel utilisateur
   * @param registerData - Données d'inscription
   * @returns Données utilisateur (sans hash du mot de passe)
   * @throws ConflictException si l'email ou pseudo est déjà utilisé
   */
  async register(registerData: RegisterInput): Promise<AuthUser> {
    const { pseudo, email, password } = registerData;

    // Valider la force du mot de passe avant les opérations en BDD
    this.validatePassword(password);

    // Hacher le mot de passe
    const motDePasseHash = await this.hashPassword(password);

    try {
      // Créer l'utilisateur - va lever P2002 si email ou pseudo existent déjà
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
      const errorObj = error as { code?: string; meta?: { target?: string[] } };
      const isP2002 =
        (error instanceof PrismaClientKnownRequestError && error.code === "P2002") ||
        errorObj?.code === "P2002";

      if (isP2002) {
        const target = errorObj.meta?.target;

        if (target?.includes("email")) {
          throw new ConflictException("Email déjà utilisé");
        }
        if (target?.includes("pseudo")) {
          throw new ConflictException("Pseudo déjà utilisé");
        }

        throw new ConflictException("Un champ unique est déjà utilisé");
      }

      // Re-throw other errors
      throw error;
    }
  }

  /**
   * Connexion d'un utilisateur
   * @param loginData - Identifiants de connexion
   * @returns Token d'accès et données utilisateur
   */
  async login(loginData: LoginInput): Promise<{ accessToken: string; user: AuthUser }> {
    const { email, password } = loginData;
    const normalizedEmail = email.toLowerCase();

    // Vérifier la limite de débit
    this.checkRateLimit(normalizedEmail);

    // Rechercher l'utilisateur
    const user = (await (
      this.prisma.utilisateur as unknown as {
        findUnique: (where: unknown) => Promise<PrismaUser | null>;
      }
    ).findUnique({
      where: { email: normalizedEmail },
    })) satisfies PrismaUser | null;

    // Vérifier le mot de passe - même si l'utilisateur n'existe pas
    // Cela prévient les attaques par timing qui révèlent si un email est enregistré
    let isValid = false;
    if (user) {
      isValid = await this.verifyPassword(user.motDePasseHash, password);
    } else {
      // Vérification factice en utilisant un hash factice pour consommer le même temps
      // Cela prévient les attaques par timing qui pourraient énumérer les emails enregistrés
      if (this.dummyHash) {
        await this.verifyPassword(this.dummyHash, password).catch(() => {
          // Ignorer silencieusement l'erreur
        });
      }
    }

    if (!user || !isValid) {
      this.recordFailedAttempt(normalizedEmail);
      throw new UnauthorizedException("Email ou mot de passe incorrect");
    }

    // Effacer les tentatives échouées en cas de connexion réussie
    this.loginAttempts.delete(normalizedEmail);

    // Générer le JWT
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
   * Déconnecter un utilisateur (invalider le token - géré par le client)
   * Note : Les JWT sans état signifient que la déconnexion est gérée côté client
   */
  logout(): { message: string } {
    return { message: "Déconnecté avec succès" };
  }

  /**
   * Vérifier si un email est sous limite de débit
   * @param email - Email de l'utilisateur
   * @throws HttpException avec statut 429 si la limite est dépassée
   */
  private checkRateLimit(email: string): void {
    const attempt = this.loginAttempts.get(email);

    if (!attempt) {
      return;
    }

    const now = Date.now();
    const timeSinceFirstAttempt = now - attempt.timestamp;

    // Réinitialiser si la fenêtre est expirée
    if (timeSinceFirstAttempt > this.ATTEMPT_WINDOW_MS) {
      this.loginAttempts.delete(email);
      return;
    }

    // Vérifier si la limite est dépassée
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
   * Enregistrer une tentative de connexion échouée pour la limite de débit
   * @param email - Email de l'utilisateur
   */
  private recordFailedAttempt(email: string): void {
    const attempt = this.loginAttempts.get(email);

    if (!attempt) {
      this.loginAttempts.set(email, { count: 1, timestamp: Date.now() });
    } else {
      const now = Date.now();
      const timeSinceFirstAttempt = now - attempt.timestamp;

      // Réinitialiser si la fenêtre est expirée
      if (timeSinceFirstAttempt > this.ATTEMPT_WINDOW_MS) {
        this.loginAttempts.set(email, { count: 1, timestamp: now });
      } else {
        attempt.count++;
      }
    }
  }

  /**
   * Valider la force du mot de passe
   * @param password - Mot de passe à valider
   * @throws BadRequestException si le mot de passe est trop faible
   */
  private validatePassword(password: string): void {
    // Minimum 8 caractères (enforced par le schéma Zod)
    // Doit avoir au moins une majuscule, minuscule, chiffre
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
   * Supprimer les données sensibles de l'objet utilisateur
   * @param user - Objet utilisateur avec hash du mot de passe
   * @returns Objet utilisateur sans hash du mot de passe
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
