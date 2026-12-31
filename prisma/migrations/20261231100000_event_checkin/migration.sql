-- AlterTable
ALTER TABLE "first_timer_links" ADD COLUMN     "event_id" INTEGER;

-- CreateTable
CREATE TABLE "checkin_events" (
    "id" SERIAL NOT NULL,
    "token" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'special',
    "date" DATE,
    "opens_at" TIMESTAMP(3),
    "closes_at" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkin_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkins" (
    "id" SERIAL NOT NULL,
    "event_id" INTEGER NOT NULL,
    "member_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "is_new" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL DEFAULT 'checkin',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkin_limits" (
    "bucket" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "reset_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checkin_limits_pkey" PRIMARY KEY ("bucket")
);

-- CreateIndex
CREATE UNIQUE INDEX "checkin_events_token_key" ON "checkin_events"("token");

-- CreateIndex
CREATE INDEX "checkins_member_id_idx" ON "checkins"("member_id");

-- CreateIndex
CREATE UNIQUE INDEX "checkins_event_id_member_id_date_key" ON "checkins"("event_id", "member_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "first_timer_links_event_id_key" ON "first_timer_links"("event_id");

-- AddForeignKey
ALTER TABLE "first_timer_links" ADD CONSTRAINT "first_timer_links_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "checkin_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "checkin_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

