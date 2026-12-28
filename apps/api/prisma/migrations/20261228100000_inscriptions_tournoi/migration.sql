-- CreateEnum
CREATE TYPE "ModeInscription" AS ENUM ('OUVERTE', 'VALIDATION', 'ADMIN');

-- AlterTable
ALTER TABLE "tournois" ADD COLUMN     "champsInscription" JSONB,
ADD COLUMN     "modeInscription" "ModeInscription" NOT NULL DEFAULT 'OUVERTE',
ADD COLUMN     "places" INTEGER;
