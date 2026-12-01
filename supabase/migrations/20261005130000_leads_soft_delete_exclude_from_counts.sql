-- Ensure soft-deleted leads are excluded from every
-- normal campaign-level count / aggregate, not just application-layer SELECTs.
-- Fixes:
--   1. refresh_campaign_post_qa / refresh_campaign_achieved: exclude soft-deleted leads
--      from the COUNT(*) subqueries that maintain campaigns.post_qa / campaigns.achieved.
--   2. leads_post_qa_trigger / leads_achieved_trigger: also fire when
--      lead_is_mark_as_deleted changes, so soft-deleting a lead immediately refreshes
--      its campaign's counts instead of only on the next qa_status/delivery_status change.
--   3. tl_campaign_lead_counts: exclude soft-deleted leads from the TL campaigns list RPC.
--   4. cmd_process_lead_status_change: exclude soft-deleted leads from campaign_metrics
--      counters, and treat a soft-deleted lead as not found (same as a missing row).

CREATE OR REPLACE FUNCTION public.refresh_campaign_post_qa(p_campaign_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.campaigns c
  SET post_qa = (
    SELECT COUNT(*)::integer
    FROM public.leads l
    WHERE l.campaign_id = c.id
      AND l.organization_id = c.organization_id
      AND l.qa_status = 'qualified'
      AND l.lead_is_mark_as_deleted = false
  )
  WHERE c.id = p_campaign_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_campaign_achieved(p_campaign_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.campaigns c
  SET achieved = (
    SELECT COUNT(*)::integer
    FROM public.leads l
    WHERE l.campaign_id = c.id
      AND l.organization_id = c.organization_id
      AND lower(trim(coalesce(l.delivery_status, ''))) = 'delivered'
      AND l.lead_is_mark_as_deleted = false
  )
  WHERE c.id = p_campaign_id;
END;
$$;

DROP TRIGGER IF EXISTS leads_post_qa_trigger ON public.leads;
CREATE TRIGGER leads_post_qa_trigger
  AFTER INSERT OR UPDATE OF qa_status, campaign_id, lead_is_mark_as_deleted OR DELETE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.leads_post_qa_trigger_fn();

DROP TRIGGER IF EXISTS leads_achieved_trigger ON public.leads;
CREATE TRIGGER leads_achieved_trigger
  AFTER INSERT OR UPDATE OF delivery_status, campaign_id, lead_is_mark_as_deleted OR DELETE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.leads_achieved_trigger_fn();

-- Re-sync existing campaigns now that the definitions exclude soft-deleted leads.
UPDATE public.campaigns c
SET post_qa = (
  SELECT COUNT(*)::integer
  FROM public.leads l
  WHERE l.campaign_id = c.id
    AND l.organization_id = c.organization_id
    AND l.qa_status = 'qualified'
    AND l.lead_is_mark_as_deleted = false
)
WHERE EXISTS (SELECT 1 FROM public.leads l WHERE l.campaign_id = c.id);

UPDATE public.campaigns c
SET achieved = (
  SELECT COUNT(*)::integer
  FROM public.leads l
  WHERE l.campaign_id = c.id
    AND l.organization_id = c.organization_id
    AND lower(trim(coalesce(l.delivery_status, ''))) = 'delivered'
    AND l.lead_is_mark_as_deleted = false
)
WHERE EXISTS (SELECT 1 FROM public.leads l WHERE l.campaign_id = c.id);

UPDATE public.campaigns c
SET pending_allocation = GREATEST(0, COALESCE(c.total_allocation, 0) - COALESCE(c.achieved, 0));

-- tl_campaign_lead_counts: same signature/return type as the existing function, REPLACE is safe.
CREATE OR REPLACE FUNCTION public.tl_campaign_lead_counts(
  p_org_id uuid,
  p_campaign_ids uuid[]
)
RETURNS TABLE (
  campaign_id uuid,
  total_leads bigint,
  qualified_leads bigint,
  disqualified_leads bigint,
  delivered_leads bigint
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
    )::bigint AS delivered_leads
  FROM public.leads l
  WHERE l.organization_id = p_org_id
    AND l.campaign_id = ANY(p_campaign_ids)
    AND l.lead_is_mark_as_deleted = false
  GROUP BY l.campaign_id;
$$;

-- cmd_process_lead_status_change: same signature/return type, REPLACE is safe.
CREATE OR REPLACE FUNCTION public.cmd_process_lead_status_change(
  p_lead_id uuid,
  p_new_status text,
  p_new_consent text,
  p_changed_by uuid,
  p_reason text DEFAULT NULL,
  p_old_status text DEFAULT NULL,
  p_old_consent text DEFAULT NULL,
  p_ip_address text DEFAULT NULL,
  p_alert_type text DEFAULT NULL,
  p_alert_title text DEFAULT NULL,
  p_alert_message text DEFAULT NULL,
  p_alert_severity text DEFAULT 'medium',
  p_alert_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_campaign_id uuid;
  v_org_id uuid;
  v_alert_id uuid := NULL;
  v_existing_alert_id uuid := NULL;
  v_deduped boolean := false;
  v_reason_code varchar(255);
  v_meta jsonb;
BEGIN
  SELECT campaign_id, organization_id
    INTO v_campaign_id, v_org_id
  FROM public.leads
  WHERE id = p_lead_id
    AND lead_is_mark_as_deleted = false;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found: %', p_lead_id;
  END IF;

  UPDATE public.leads
  SET
    status = p_new_status,
    consent_status = p_new_consent,
    updated_at = now(),
    qualified_at = CASE
      WHEN p_new_status = 'qualified' THEN COALESCE(qualified_at, now())
      ELSE qualified_at
    END,
    registered_at = CASE
      WHEN p_new_status = 'registered' THEN COALESCE(registered_at, now())
      ELSE registered_at
    END
  WHERE id = p_lead_id
    AND lead_is_mark_as_deleted = false;

  v_reason_code :=
    CASE
      WHEN p_reason IS NOT NULL AND length(trim(p_reason)) > 0 THEN left(trim(p_reason), 255)
      ELSE NULL
    END;

  v_meta := COALESCE(p_alert_metadata, '{}'::jsonb);

  INSERT INTO public.lead_history (
    lead_id,
    changed_by,
    change_type,
    old_value,
    new_value,
    reason,
    ip_address,
    previous_status,
    new_status,
    trigger_source,
    reason_code,
    metadata
  )
  VALUES (
    p_lead_id,
    p_changed_by,
    'status_change',
    jsonb_build_object('status', p_old_status, 'consent_status', p_old_consent),
    jsonb_build_object('status', p_new_status, 'consent_status', p_new_consent),
    p_reason,
    NULLIF(trim(p_ip_address), ''),
    p_old_status,
    p_new_status,
    'system',
    v_reason_code,
    v_meta
  );

  INSERT INTO public.campaign_metrics (campaign_id)
  VALUES (v_campaign_id)
  ON CONFLICT (campaign_id) DO NOTHING;

  UPDATE public.campaign_metrics
  SET
    total_leads = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND lead_is_mark_as_deleted = false),
    qa_pending_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'qa_pending' AND lead_is_mark_as_deleted = false),
    qualified_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'qualified' AND lead_is_mark_as_deleted = false),
    registered_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'registered' AND lead_is_mark_as_deleted = false),
    attended_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'attended' AND lead_is_mark_as_deleted = false),
    disqualified_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'disqualified' AND lead_is_mark_as_deleted = false),
    no_show_count = (SELECT count(*) FROM public.leads WHERE campaign_id = v_campaign_id AND status = 'no_show' AND lead_is_mark_as_deleted = false),
    total_leads_delivered = (
      SELECT count(*)
      FROM public.leads
      WHERE campaign_id = v_campaign_id AND status IN ('registered', 'attended') AND lead_is_mark_as_deleted = false
    ),
    updated_at = now()
  WHERE campaign_id = v_campaign_id;

  IF p_alert_type IS NOT NULL THEN
    SELECT id
      INTO v_existing_alert_id
    FROM public.alerts
    WHERE alert_type = p_alert_type
      AND lead_id = p_lead_id
      AND is_resolved = false
    LIMIT 1;

    IF v_existing_alert_id IS NULL THEN
      INSERT INTO public.alerts (
        organization_id,
        campaign_id,
        lead_id,
        alert_type,
        severity,
        title,
        message,
        metadata,
        created_by
      )
      VALUES (
        v_org_id,
        v_campaign_id,
        p_lead_id,
        p_alert_type,
        p_alert_severity::text,
        p_alert_title,
        p_alert_message,
        p_alert_metadata,
        p_changed_by
      )
      RETURNING id INTO v_alert_id;
    ELSE
      v_alert_id := v_existing_alert_id;
      v_deduped := true;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'alert_id', v_alert_id,
    'deduped', v_deduped,
    'campaign_id', v_campaign_id
  );
END;
$$;
