-- Soft-delete support for leads.
-- Adds lead_is_mark_as_deleted boolean column (default false).
-- Existing rows are unaffected (they default to false = not deleted).

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS lead_is_mark_as_deleted boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_leads_not_deleted
  ON public.leads (organization_id, campaign_id)
  WHERE lead_is_mark_as_deleted = false;
