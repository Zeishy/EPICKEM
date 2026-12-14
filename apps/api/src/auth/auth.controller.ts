import { Controller, Post, Body, HttpCode, HttpStatus, UseGuards, Request } from "@nestjs/common";
import { AuthService } from "./auth.service.js";
import { RegisterDto, LoginDto, LoginResponseDto } from "./dto/index.js";
import { JwtAuthGuard } from "./guards/index.js";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import type { AuthUser } from "./auth.types.js";
import type { Request as ExpressRequest } from "express";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Register a new user
   * POST /auth/register
   */
  @Post("register")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Register a new user",
    description: "Create a new user account with email, pseudo, and password",
  })
  @ApiResponse({
    status: 201,
    description: "User registered successfully",
    schema: {
      example: {
        id: "cljq4z5k80000qz088z4z4z4z",
        pseudo: "JohnDoe",
        email: "john@example.com",
        role: "UTILISATEUR",
        createdAt: "2026-12-14T12:30:00.000Z",
        updatedAt: "2026-12-14T12:30:00.000Z",
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: "Invalid input or password too weak",
  })
  @ApiResponse({
    status: 409,
    description: "Email or pseudo already in use",
  })
  async register(@Body() registerDto: RegisterDto): Promise<AuthUser> {
    return this.authService.register(registerDto);
  }

  /**
   * Login with email and password
   * POST /auth/login
   */
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Login user",
    description: "Authenticate with email and password, receive JWT token",
  })
  @ApiResponse({
    status: 200,
    description: "Login successful",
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
    description: "Invalid credentials",
  })
  @ApiResponse({
    status: 400,
    description: "Too many login attempts",
  })
  async login(@Body() loginDto: LoginDto): Promise<{ accessToken: string; user: AuthUser }> {
    return this.authService.login(loginDto);
  }

  /**
   * Logout the current user
   * POST /auth/logout
   */
  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Logout user",
    description: "Invalidate the current JWT token (client-side token removal)",
  })
  @ApiResponse({
    status: 200,
    description: "Logged out successfully",
  })
  @ApiResponse({
    status: 401,
    description: "No valid token provided",
  })
  logout(): { message: string } {
    return this.authService.logout();
  }

  /**
   * Get current user (requires authentication)
   * POST /auth/me
   */
  @Post("me")
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Get current authenticated user",
    description: "Retrieve information about the authenticated user",
  })
  @ApiResponse({
    status: 200,
    description: "Current user data",
  })
  @ApiResponse({
    status: 401,
    description: "No valid token provided",
  })
  getCurrentUser(@Request() req: ExpressRequest): AuthUser {
    return (req.user as unknown as { user: AuthUser }).user;
  }
}
