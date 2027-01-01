ALTER TABLE faculty_terms ADD COLUMN extension_until TIMESTAMPTZ(3),
 ADD CONSTRAINT extension_bounds CHECK (extension_until > greatest(register_until, late_until, add_drop_until)
 AND extension_until <= least(withdraw_until, greatest(register_until, late_until, add_drop_until) + interval '168 hours'));
ALTER TABLE offerings ADD COLUMN waitlist_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE enrollments ADD COLUMN request_key UUID;
CREATE UNIQUE INDEX enrollments_request_key_key ON enrollments(request_key);

CREATE TABLE registration_changes (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
 enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 request_key UUID NOT NULL UNIQUE, kind TEXT NOT NULL, reason TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'PENDING_REVIEW', reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 reviewed_at TIMESTAMPTZ(3), decision_note TEXT,
 CONSTRAINT change_input CHECK (kind IN ('DROP','WITHDRAW') AND length(trim(reason)) BETWEEN 1 AND 500),
 CONSTRAINT change_decision CHECK ((status='PENDING_REVIEW' AND num_nonnulls(reviewed_by,reviewed_at,decision_note)=0)
 OR (status IN ('APPROVED','REJECTED') AND num_nonnulls(reviewed_by,reviewed_at,decision_note)=3 AND length(trim(decision_note)) BETWEEN 1 AND 500))
);
CREATE UNIQUE INDEX one_open_change ON registration_changes(enrollment_id) WHERE status='PENDING_REVIEW';
CREATE INDEX registration_changes_status_created_at_idx ON registration_changes(status,created_at);
CREATE INDEX registration_changes_enrollment_id_idx ON registration_changes(enrollment_id);

CREATE TABLE registration_notices (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
 enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 event_key TEXT NOT NULL UNIQUE, outcome TEXT NOT NULL, reason TEXT, read_at TIMESTAMPTZ(3),
 attempts INTEGER NOT NULL DEFAULT 0, next_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ(3),
 CONSTRAINT delivery_count CHECK (attempts >= 0)
);
CREATE INDEX registration_notices_enrollment_id_idx ON registration_notices(enrollment_id);
CREATE INDEX registration_notices_sent_at_next_at_idx ON registration_notices(sent_at,next_at);
