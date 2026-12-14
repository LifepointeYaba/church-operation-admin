-- Remember which upload added each attendance mark, member, status change and team link,
-- so an upload can be deleted and everything it added removed.
ALTER TABLE "attendance" ADD COLUMN "upload_id" INTEGER;
ALTER TABLE "members" ADD COLUMN "upload_id" INTEGER;
ALTER TABLE "status_history" ADD COLUMN "upload_id" INTEGER;
ALTER TABLE "member_teams" ADD COLUMN "upload_id" INTEGER;

CREATE INDEX "attendance_upload_id_idx" ON "attendance"("upload_id");
CREATE INDEX "members_upload_id_idx" ON "members"("upload_id");
CREATE INDEX "status_history_upload_id_idx" ON "status_history"("upload_id");
CREATE INDEX "member_teams_upload_id_idx" ON "member_teams"("upload_id");

ALTER TABLE "attendance" ADD CONSTRAINT "attendance_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "members" ADD CONSTRAINT "members_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "member_teams" ADD CONSTRAINT "member_teams_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill for uploads made before this change. Rows are inserted right after the upload record
-- is created, so anything stamped between an attendance upload and the next upload (at most
-- 15 minutes later) on one of that upload's Sundays came from it.
WITH windows AS (
  SELECT u.id, u.uploaded_at AS starts,
    LEAST(
      u.uploaded_at + INTERVAL '15 minutes',
      COALESCE((SELECT MIN(n.uploaded_at) FROM uploads n WHERE n.uploaded_at > u.uploaded_at), 'infinity')
    ) AS ends
  FROM uploads u WHERE u.kind = 'attendance'
)
UPDATE attendance a SET upload_id = w.id
FROM windows w, services s
WHERE a.upload_id IS NULL AND s.id = a.service_id
  AND a.marked_at >= w.starts AND a.marked_at < w.ends
  AND NOT EXISTS (
    SELECT 1 FROM first_timer_responses r JOIN first_timer_links l ON l.id = r.link_id
    WHERE r.member_id = a.member_id AND l.service_date = s.date);

WITH windows AS (
  SELECT u.id, u.uploaded_at AS starts,
    LEAST(
      u.uploaded_at + INTERVAL '15 minutes',
      COALESCE((SELECT MIN(n.uploaded_at) FROM uploads n WHERE n.uploaded_at > u.uploaded_at), 'infinity')
    ) AS ends
  FROM uploads u WHERE u.kind = 'attendance'
)
UPDATE status_history h SET upload_id = w.id
FROM windows w
WHERE h.upload_id IS NULL
  AND h.changed_at >= w.starts AND h.changed_at < w.ends
  AND h.reason IN ('Imported from attendance file', 'Attended again (attendance import)');

-- Members the import created have an "Imported from attendance file" first status entry.
UPDATE members m SET upload_id = h.upload_id
FROM status_history h
WHERE m.upload_id IS NULL AND h.member_id = m.id AND h.upload_id IS NOT NULL
  AND h.old IS NULL AND h.reason = 'Imported from attendance file';

-- People approved later from an upload's review list (logged as import_approve).
WITH approvals AS (
  SELECT CAST(l.entity_id AS INTEGER) AS member_id, CAST(l.after->>'uploadId' AS INTEGER) AS upload_id, l.at
  FROM audit_log l
  WHERE l.action = 'import_approve' AND l.entity = 'member' AND l.after ? 'uploadId'
    AND EXISTS (SELECT 1 FROM uploads u WHERE u.id = CAST(l.after->>'uploadId' AS INTEGER))
)
UPDATE attendance a SET upload_id = ap.upload_id
FROM approvals ap
WHERE a.upload_id IS NULL AND a.member_id = ap.member_id
  AND a.marked_at BETWEEN ap.at - INTERVAL '2 minutes' AND ap.at;

WITH approvals AS (
  SELECT CAST(l.entity_id AS INTEGER) AS member_id, CAST(l.after->>'uploadId' AS INTEGER) AS upload_id, l.at
  FROM audit_log l
  WHERE l.action = 'import_approve' AND l.entity = 'member' AND l.after ? 'uploadId'
    AND EXISTS (SELECT 1 FROM uploads u WHERE u.id = CAST(l.after->>'uploadId' AS INTEGER))
)
UPDATE status_history h SET upload_id = ap.upload_id
FROM approvals ap
WHERE h.upload_id IS NULL AND h.member_id = ap.member_id
  AND h.changed_at BETWEEN ap.at - INTERVAL '2 minutes' AND ap.at
  AND h.reason IN ('Approved from weekly attendance import', 'Attended again (merged during import review)');

UPDATE members m SET upload_id = h.upload_id
FROM status_history h
WHERE m.upload_id IS NULL AND h.member_id = m.id AND h.upload_id IS NOT NULL
  AND h.old IS NULL AND h.reason = 'Approved from weekly attendance import';

-- Every present mark an upload contained, including ones already recorded by an earlier upload,
-- so deleting one of two overlapping uploads keeps the marks the other also had.
CREATE TABLE "upload_marks" (
    "upload_id" INTEGER NOT NULL,
    "member_id" INTEGER NOT NULL,
    "service_id" INTEGER NOT NULL,
    CONSTRAINT "upload_marks_pkey" PRIMARY KEY ("upload_id","member_id","service_id")
);
CREATE INDEX "upload_marks_member_id_service_id_idx" ON "upload_marks"("member_id", "service_id");
ALTER TABLE "upload_marks" ADD CONSTRAINT "upload_marks_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "upload_marks" ADD CONSTRAINT "upload_marks_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "upload_marks" ADD CONSTRAINT "upload_marks_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO upload_marks (upload_id, member_id, service_id)
SELECT upload_id, member_id, service_id FROM attendance WHERE upload_id IS NOT NULL
ON CONFLICT DO NOTHING;
