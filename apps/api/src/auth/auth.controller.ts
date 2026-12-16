import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  Request,
  Get,
} from "@nestjs/common";
import { AuthService } from "./auth.service.js";
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js";
import { RegisterSchema, LoginSchema } from "./auth.schemas.js";
import { LoginResponseDto } from "./dto/index.js";
import { JwtAuthGuard } from "./guards/index.js";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import type { AuthUser } from "./auth.types.js";
import type { Request as ExpressRequest } from "express";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Créer un compte utilisateur",
    description: "Inscription avec validation de l'email, du pseudo et du mot de passe",
  })
  @ApiResponse({
    status: 201,
    description: "Utilisateur créé avec succès",
    schema: {
      example: {
        id: "cljq4z5k80000qz088z4z4z4z",
        pseudo: "JohnDoe",
        email: "john@example.com",
        role: "UTILISATEUR",
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: "Données invalides ou mot de passe faible",
  })
  @ApiResponse({
    status: 409,
    description: "Email ou pseudo déjà utilisé",
  })
  async register(
    @Body(new ZodValidationPipe(RegisterSchema))
    registerData: {
      pseudo: string;
      email: string;
      password: string;
    },
  ): Promise<AuthUser> {
    return this.authService.register(registerData);
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Se connecter",
    description: "Authentification avec email et mot de passe, reçoit un JWT valide 24h",
  })
  @ApiResponse({
    status: 200,
    description: "Connexion réussie",
    type: LoginResponseDto,
    schema: {
      example: {
        accessToken: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
        user: {
          id: "cljq4z5k80000qz088z4z4z4z",
          pseudo: "JohnDoe",
          email: "john@example.com",
          role: "UTILISATEUR",
        },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: "Identifiants invalides",
  })
  @ApiResponse({
    status: 429,
    description: "Trop de tentatives de connexion",
  })
  async login(
    @Body(new ZodValidationPipe(LoginSchema))
    loginData: {
      email: string;
      password: string;
    },
  ): Promise<{ accessToken: string; user: AuthUser }> {
    return this.authService.login(loginData);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Se déconnecter",
    description: "Invalider le JWT (suppression du token côté client)",
  })
  @ApiResponse({
    status: 200,
    description: "Déconnexion réussie",
  })
  @ApiResponse({
    status: 401,
    description: "Token invalide ou absent",
  })
  logout(): { message: string } {
    return this.authService.logout();
  }

  @Get("me")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Récupérer l'utilisateur courant",
    description: "Obtenir les informations de l'utilisateur authentifié",
  })
  @ApiResponse({
    status: 200,
    description: "Données de l'utilisateur courant",
  })
  @ApiResponse({
    status: 401,
    description: "Token invalide ou absent",
  })
  getCurrentUser(@Request() req: ExpressRequest): AuthUser {
    return req.user as AuthUser;
  }
}
