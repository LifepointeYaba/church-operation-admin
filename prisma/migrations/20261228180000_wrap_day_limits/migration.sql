-- AlterTable
ALTER TABLE "wrap_campaigns" ADD COLUMN     "day_limits" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
