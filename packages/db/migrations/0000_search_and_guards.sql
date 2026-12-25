-- Search indexes and append-only guards (hand-written).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
-- Full-text search over approved candidate fields only (no contact details, no notes).
CREATE INDEX IF NOT EXISTS candidate_fts ON candidate USING gin (
  to_tsvector('simple', coalesce(full_name,'') || ' ' || coalesce(preferred_name,'') || ' ' || coalesce(current_title,'') || ' ' ||
    coalesce(current_employer,'') || ' ' || coalesce(location,'') || ' ' || coalesce(source,''))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS candidate_name_trgm ON candidate USING gin (lower(full_name) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS doc_fts ON candidate_document USING gin (to_tsvector('english', coalesce(extracted_text,'')));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS job_fts ON job USING gin (
  to_tsvector('english', coalesce(title,'') || ' ' || coalesce(location,'') || ' ' || coalesce(description,''))
);
--> statement-breakpoint
-- Business activity and the security audit log are append-only. Purge and anonymisation set
-- kestrel.allow_rewrite = 'on' inside their own transaction (SET LOCAL), which is the only way through.
CREATE OR REPLACE FUNCTION kestrel_append_only() RETURNS trigger AS $$
BEGIN
  IF coalesce(current_setting('kestrel.allow_rewrite', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER activity_append_only BEFORE UPDATE OR DELETE ON activity FOR EACH ROW EXECUTE FUNCTION kestrel_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW EXECUTE FUNCTION kestrel_append_only();
--> statement-breakpoint
CREATE TRIGGER stage_history_append_only BEFORE UPDATE OR DELETE ON candidate_job_stage_history FOR EACH ROW EXECUTE FUNCTION kestrel_append_only();
