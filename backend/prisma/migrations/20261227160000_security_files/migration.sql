ALTER TABLE users
  ADD COLUMN mfa_secret text,
  ADD COLUMN mfa_step bigint,
  ADD COLUMN mfa_recovery text[] NOT NULL DEFAULT '{}',
  ADD COLUMN mfa_pending text,
  ADD COLUMN mfa_challenge text UNIQUE,
  ADD COLUMN mfa_until timestamptz(3),
  ADD CONSTRAINT mfa_challenge_pair CHECK ((mfa_challenge IS NULL) = (mfa_until IS NULL));
ALTER TABLE auth_sessions ADD COLUMN mfa_verified boolean NOT NULL DEFAULT false;
CREATE FUNCTION invalidate_security_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.state, OLD.role, OLD.faculty_id, OLD.program_id, OLD.password_hash, OLD.email)
     IS DISTINCT FROM (NEW.state, NEW.role, NEW.faculty_id, NEW.program_id, NEW.password_hash, NEW.email) THEN
    NEW.mfa_challenge := NULL;
    NEW.mfa_until := NULL;
    NEW.mfa_pending := NULL;
    UPDATE auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invalidate_security_context BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION invalidate_security_context();

CREATE TABLE security_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz(3) NOT NULL DEFAULT now(),
  bucket text NOT NULL UNIQUE, hits integer NOT NULL DEFAULT 1, expires_at timestamptz(3) NOT NULL
);
CREATE INDEX security_windows_expires_at_idx ON security_windows(expires_at);
CREATE TABLE material_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz(3) NOT NULL DEFAULT now(),
  post_id uuid NOT NULL REFERENCES course_posts(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0), file_key text NOT NULL UNIQUE,
  file_name text NOT NULL, file_type text NOT NULL, file_size integer NOT NULL CHECK (file_size BETWEEN 1 AND 536870912),
  UNIQUE(post_id, revision)
);
CREATE INDEX material_versions_created_at_idx ON material_versions(created_at);
CREATE INDEX audit_events_created_at_idx ON audit_events(created_at);
