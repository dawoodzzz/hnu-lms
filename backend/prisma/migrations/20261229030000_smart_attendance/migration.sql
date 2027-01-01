BEGIN;
CREATE TABLE attendance_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  held_on date NOT NULL,
  mode text NOT NULL,
  staff_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  revision integer NOT NULL DEFAULT 1,
  opened_at timestamptz(3), late_at timestamptz(3), closes_at timestamptz(3), closed_at timestamptz(3),
  CONSTRAINT attendance_session_revision CHECK (revision > 0),
  CONSTRAINT attendance_session_window CHECK (
    (mode IN ('MANUAL','SKIPPED') AND opened_at IS NULL AND late_at IS NULL AND closes_at IS NULL AND closed_at IS NULL)
    OR (mode = 'SMART' AND opened_at IS NOT NULL AND closes_at IS NOT NULL AND opened_at < closes_at
        AND (late_at IS NULL OR (opened_at < late_at AND late_at < closes_at))
        AND (closed_at IS NULL OR closed_at >= opened_at))
  )
);
CREATE UNIQUE INDEX attendance_sessions_meeting_id_held_on_key ON attendance_sessions(meeting_id,held_on);
CREATE INDEX attendance_sessions_staff_id_idx ON attendance_sessions(staff_id);
INSERT INTO attendance_sessions(meeting_id,held_on,mode,staff_id,created_at)
  SELECT DISTINCT ON (meeting_id,held_on) meeting_id,held_on,'MANUAL',marked_by,created_at
  FROM attendance ORDER BY meeting_id,held_on,created_at,id;

-- One current decision per student, never a location history.
CREATE TABLE attendance_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  session_id uuid NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  decision text NOT NULL,
  checked_at timestamptz(3) NOT NULL,
  CONSTRAINT attendance_decision CHECK(decision IN ('VERIFIED','OUTSIDE','UNCERTAIN','NO_LOCATION','NO_CAMERA','STALE'))
);
CREATE UNIQUE INDEX attendance_checks_session_id_enrollment_id_key ON attendance_checks(session_id,enrollment_id);
CREATE INDEX attendance_checks_enrollment_id_idx ON attendance_checks(enrollment_id);
COMMIT;
