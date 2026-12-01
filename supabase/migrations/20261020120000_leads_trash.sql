-- Lead Trash for TL / STL.
--
-- A lead is NEVER physically deleted. Three states:
--   active           lead_is_mark_as_deleted = false
--   in Trash         lead_is_mark_as_deleted = true  AND lead_in_trash = true   (can be restored)
--   removed (hidden) lead_is_mark_as_deleted = true  AND lead_in_trash = false  (kept in the DB, not shown anywhere)
--
-- lead_is_mark_as_deleted keeps its existing meaning ("hidden from every normal list and count"), so all
-- existing queries, counts and database triggers keep working unchanged. lead_in_trash only decides
-- whether a hidden lead is still visible (and restorable) in the Trash screen.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS lead_in_trash boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trashed_at timestamptz,
  ADD COLUMN IF NOT EXISTS trashed_by uuid,
  ADD COLUMN IF NOT EXISTS trash_removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS trash_removed_by uuid;

-- Leads that were already deleted before this feature go into Trash so they can be restored.
UPDATE public.leads
SET lead_in_trash = true,
    trashed_at = COALESCE(trashed_at, now())
WHERE lead_is_mark_as_deleted = true
  AND lead_in_trash = false
  AND trash_removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_leads_in_trash
  ON public.leads (organization_id, campaign_id, trashed_at DESC)
  WHERE lead_in_trash = true;
