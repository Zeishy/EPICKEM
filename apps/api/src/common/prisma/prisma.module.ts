import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

/**
 * Global Prisma module that provides PrismaService
 * to all modules without having to import it explicitly.
 *
 * Usage: Import PrismaModule in your module's imports array
 * and inject PrismaService where needed
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
