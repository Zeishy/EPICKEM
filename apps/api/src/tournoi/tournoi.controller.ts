import {
  Controller,
  Post,
  Patch,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Query,
} from "@nestjs/common";
import { TournoiService } from "./tournoi.service.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import {
  CreateTournoiInputSchema,
  UpdateTournoiInputSchema,
  type CreateTournoiInput,
  type UpdateTournoiInput,
} from "./tournoi.schemas.js";
import type { Request } from "express";
import type { Tournoi } from "@prisma/client";

interface AuthenticatedRequest extends Request {
  user?: {
    sub: string;
    email: string;
    pseudo: string;
  };
}

@Controller("tournois")
export class TournoiController {
  constructor(private readonly tournoiService: TournoiService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body(new ZodValidationPipe(CreateTournoiInputSchema)) input: CreateTournoiInput,
    @Req() req: AuthenticatedRequest,
  ): Promise<Tournoi> {
    const userId = req.user?.sub;
    return this.tournoiService.createTournoi(input, userId);
  }

  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateTournoiInputSchema)) input: UpdateTournoiInput,
    @Req() req: AuthenticatedRequest,
  ): Promise<Tournoi> {
    const userId = req.user?.sub;
    return this.tournoiService.updateTournoi(id, input, userId);
  }

  @Get(":id")
  async getById(@Param("id") id: string): Promise<Tournoi> {
    const tournoi = await this.tournoiService.getTournoiById(id);
    if (!tournoi) {
      throw new Error(`Tournament with ID "${id}" not found`);
    }
    return tournoi;
  }

  @Get("by-slug/:slug")
  async getBySlug(@Param("slug") slug: string): Promise<Tournoi> {
    const tournoi = await this.tournoiService.getTournoiBySlug(slug);
    if (!tournoi) {
      throw new Error(`Tournament with slug "${slug}" not found`);
    }
    return tournoi;
  }

  @Get()
  async list(
    @Query("skip") skip?: string,
    @Query("take") take?: string,
    @Query("jeuId") jeuId?: string,
    @Query("visibilite") visibilite?: string,
    @Query("statut") statut?: string,
  ): Promise<Tournoi[]> {
    return this.tournoiService.listTournois({
      skip: skip ? parseInt(skip, 10) : undefined,
      take: take ? parseInt(take, 10) : undefined,
      jeuId,
      visibilite,
      statut,
    });
  }
}
