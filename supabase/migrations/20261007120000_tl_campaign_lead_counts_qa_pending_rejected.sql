-- Extend tl_campaign_lead_counts with qa_pending_leads and client_rejected_leads,
-- so the STL campaigns list (and anything else calling this RPC) can show
-- "QA Pending" and "Client Rejected" counts without a separate query.
-- Return type changed, so REPLACE alone fails — drop then recreate.

DROP FUNCTION IF EXISTS public.tl_campaign_lead_counts(uuid, uuid[]);

CREATE FUNCTION public.tl_campaign_lead_counts(
  p_org_id uuid,
  p_campaign_ids uuid[]
)
RETURNS TABLE (
  campaign_id uuid,
  total_leads bigint,
  qualified_leads bigint,
  disqualified_leads bigint,
  delivered_leads bigint,
  qa_pending_leads bigint,
  client_rejected_leads bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.campaign_id,
    COUNT(*)::bigint AS total_leads,
    COUNT(*) FILTER (
      WHERE lower(trim(coalesce(l.qa_status, ''))) IN ('qualified', 'approved', 'pass')
    )::bigint AS qualified_leads,
    COUNT(*) FILTER (
      WHERE lower(trim(coalesce(l.qa_status, ''))) = 'disqualified'
    )::bigint AS disqualified_leads,
    COUNT(*) FILTER (
      WHERE lower(trim(coalesce(l.delivery_status, ''))) = 'delivered'
    )::bigint AS delivered_leads,
    COUNT(*) FILTER (
      WHERE coalesce(trim(l.qa_status), '') = ''
    )::bigint AS qa_pending_leads,
    COUNT(*) FILTER (
      WHERE lower(trim(coalesce(l.delivery_status, ''))) = 'client_rejected'
    )::bigint AS client_rejected_leads
  FROM public.leads l
  WHERE l.organization_id = p_org_id
    AND l.campaign_id = ANY(p_campaign_ids)
    AND l.lead_is_mark_as_deleted = false
  GROUP BY l.campaign_id;
$$;

COMMENT ON FUNCTION public.tl_campaign_lead_counts(uuid, uuid[]) IS
  'Aggregated lead counts per campaign for TL/STL campaigns list APIs (includes disqualified, qa_pending, client_rejected).';
  
GRANT EXECUTE ON FUNCTION public.tl_campaign_lead_counts(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tl_campaign_lead_counts(uuid, uuid[]) TO service_role;
