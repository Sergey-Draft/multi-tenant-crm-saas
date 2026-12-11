-- AlterTable
ALTER TABLE "Lead" ADD COLUMN "importKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Lead_companyId_importKey_key" ON "Lead"("companyId", "importKey");
