-- Year wrap: one campaign per year, one recipient per member (never emailed twice), test emails, and email opt-out.
-- AlterTable
ALTER TABLE "members" ADD COLUMN     "email_opt_out_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "wrap_campaigns" (
    "id" SERIAL NOT NULL,
    "year" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "whatsapp" TEXT NOT NULL,
    "categories" JSONB NOT NULL,
    "batch_size" INTEGER NOT NULL DEFAULT 100,
    "tested_hash" TEXT,
    "approved_at" TIMESTAMP(3),
    "approved_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wrap_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrap_recipients" (
    "id" SERIAL NOT NULL,
    "campaign_id" INTEGER NOT NULL,
    "member_id" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "email" TEXT,
    "error" TEXT,
    "attempted_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "whatsapp_at" TIMESTAMP(3),
    "opened_at" TIMESTAMP(3),

    CONSTRAINT "wrap_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrap_tests" (
    "id" SERIAL NOT NULL,
    "campaign_id" INTEGER NOT NULL,
    "member_id" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "sent_to" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wrap_tests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wrap_campaigns_year_key" ON "wrap_campaigns"("year");

-- CreateIndex
CREATE UNIQUE INDEX "wrap_recipients_token_key" ON "wrap_recipients"("token");

-- CreateIndex
CREATE INDEX "wrap_recipients_campaign_id_status_idx" ON "wrap_recipients"("campaign_id", "status");

-- CreateIndex
CREATE INDEX "wrap_recipients_member_id_idx" ON "wrap_recipients"("member_id");

-- CreateIndex
CREATE UNIQUE INDEX "wrap_recipients_campaign_id_member_id_key" ON "wrap_recipients"("campaign_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "wrap_tests_token_key" ON "wrap_tests"("token");

-- CreateIndex
CREATE INDEX "wrap_tests_campaign_id_idx" ON "wrap_tests"("campaign_id");

-- CreateIndex
CREATE INDEX "wrap_tests_member_id_idx" ON "wrap_tests"("member_id");

-- AddForeignKey
ALTER TABLE "wrap_recipients" ADD CONSTRAINT "wrap_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "wrap_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrap_recipients" ADD CONSTRAINT "wrap_recipients_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrap_tests" ADD CONSTRAINT "wrap_tests_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "wrap_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrap_tests" ADD CONSTRAINT "wrap_tests_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

