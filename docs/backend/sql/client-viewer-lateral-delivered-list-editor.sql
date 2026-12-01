-- =============================================================================
-- client_viewer mobile leads list — LATERAL RPC + campaign delivered_at index
-- Run in Supabase SQL Editor (production-capable). STAGING first recommended.
--
-- Why:
--   Mobile client_viewer sorts by delivered_at DESC. With campaigns!inner +
--   campaigns.client_id, Postgres often walks idx_leads_org_delivery_delivered_at_live
--   (org-wide delivered stream) and filters client_id. Buried clients can scan
--   ~34k org rows (~3–4s cold). Campaigns-first + LATERAL top-N per campaign
--   keeps work client-scoped (~1–2 ms with the supporting index).
--
-- Scope:
--   Bound client_id viewers, all-campaigns list (no campaign_id filter),
--   delivery_status = 'delivered'. Email-override / single-campaign paths
--   keep the existing PostgREST query.
--
-- Security (S-01-class):
--   SECURITY DEFINER + caller-supplied p_client_id must NOT be executable by
--   `authenticated`. GRANT EXECUTE to service_role ONLY. The Next.js API calls
--   this via the admin client after requireApi has resolved the caller's
--   organization_id + client_id. Inside the function: refuse any end-user JWT
--   (auth.uid() IS NOT NULL), and when a JWT is present (misconfigured grants)
--   also require p_client_id = users.client_id for that uid.
--
-- delivered_at:
--   Production has delivered rows with delivered_at IS NULL (~103). INCLUDE them.
--   Order: delivered_at DESC NULLS LAST, id DESC — matches
--   idx_leads_campaign_delivered_at_live and the web client_viewer list
--   (PostgREST nullsFirst:false). Cursor crosses dated → null tail without
--   gaps/duplicates; null-tail cursor carries a NULL date + id.
--
-- IMPORTANT:
--   CREATE INDEX CONCURRENTLY must NOT run inside a transaction block.
--   Run EACH statement separately (one statement per editor run).
--   RPC CREATE OR REPLACE is transactional and safe to re-run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- BEFORE checks (catalog only)
-- -----------------------------------------------------------------------------
-- Expect: idx_leads_campaign_delivered_at_live missing (or already present → skip apply 1)
-- Expect: list_client_viewer_delivered_leads_page missing (or present → replace)

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'leads'
  AND indexname IN (
    'idx_leads_campaign_delivered_at_live',
    'idx_leads_org_delivery_delivered_at_live'
  )
ORDER BY indexname;

SELECT p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'list_client_viewer_delivered_leads_page';

-- -----------------------------------------------------------------------------
-- APPLY 1 — supporting index (ONE STATEMENT; not in a transaction)
-- -----------------------------------------------------------------------------
-- Partial index: live delivered leads by campaign for LATERAL ORDER BY + LIMIT.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_campaign_delivered_at_live
  ON public.leads (campaign_id, delivered_at DESC NULLS LAST, id DESC)
  WHERE lead_is_mark_as_deleted = false
    AND delivery_status = 'delivered';

-- -----------------------------------------------------------------------------
-- AFTER APPLY 1
-- -----------------------------------------------------------------------------

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_leads_campaign_delivered_at_live';
-- Expect: 1 row

-- -----------------------------------------------------------------------------
-- APPLY 2 — LATERAL page RPC (ONE STATEMENT; may re-run)
-- -----------------------------------------------------------------------------
-- service_role only. API supplies org + client_id after requireApi.
-- Returns limit+1 style rows for cursor pagination (caller slices).

CREATE OR REPLACE FUNCTION public.list_client_viewer_delivered_leads_page(
  p_organization_id uuid,
  p_client_id uuid,
  p_limit integer DEFAULT 21,
  p_cursor_delivered_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  lead_id text,
  campaign_id uuid,
  name text,
  first_name text,
  last_name text,
  job_title text,
  company_name text,
  client_disposition text,
  delivery_status text,
  appointment timestamptz,
  created_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz,
  campaign_uuid uuid,
  campaign_name text,
  campaign_code text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_user_client_id uuid;
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 21), 101));
BEGIN
  -- Primary runtime gate: admin/service client has no end-user JWT.
  -- Grants already revoke EXECUTE from authenticated; this refuses if grants drift.
  IF v_uid IS NOT NULL THEN
    SELECT u.client_id INTO v_user_client_id
    FROM public.users u
    WHERE u.id = v_uid;

    -- Defense in depth: even under a user JWT, never honor a foreign p_client_id.
    IF p_client_id IS DISTINCT FROM v_user_client_id THEN
      RAISE EXCEPTION 'not authorized'
        USING ERRCODE = '42501',
              HINT = 'list_client_viewer_delivered_leads_page: p_client_id must match caller client_id';
    END IF;

    -- Intended call path is service_role (auth.uid() IS NULL). Refuse end-user JWT.
    RAISE EXCEPTION 'not authorized'
      USING ERRCODE = '42501',
            HINT = 'list_client_viewer_delivered_leads_page is service_role only';
  END IF;

  IF p_organization_id IS NULL OR p_client_id IS NULL THEN
    RAISE EXCEPTION 'organization_id and client_id are required'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    l.id,
    l.lead_id,
    l.campaign_id,
    l.name,
    l.first_name,
    l.last_name,
    l.job_title,
    l.company_name,
    l.client_disposition,
    l.delivery_status,
    l.appointment,
    l.created_at,
    l.delivered_at,
    l.updated_at,
    c.id AS campaign_uuid,
    c.name AS campaign_name,
    c.campaign_id AS campaign_code
  FROM public.campaigns c
  JOIN LATERAL (
    SELECT
      x.id,
      x.lead_id,
      x.campaign_id,
      x.name,
      x.first_name,
      x.last_name,
      x.job_title,
      x.company_name,
      x.client_disposition,
      x.delivery_status,
      x.appointment,
      x.created_at,
      x.delivered_at,
      x.updated_at
    FROM public.leads x
    WHERE x.campaign_id = c.id
      AND x.organization_id = p_organization_id
      AND x.lead_is_mark_as_deleted = false
      AND x.delivery_status = 'delivered'
      AND (
        -- First page: no cursor id.
        p_cursor_id IS NULL
        -- Dated cursor: older dated rows, same-instant lower id, or entire NULL tail.
        OR (
          p_cursor_delivered_at IS NOT NULL
          AND (
            (x.delivered_at IS NOT NULL AND x.delivered_at < p_cursor_delivered_at)
            OR (x.delivered_at IS NOT NULL AND x.delivered_at = p_cursor_delivered_at AND x.id < p_cursor_id)
            OR x.delivered_at IS NULL
          )
        )
        -- Null-tail cursor: already among NULL delivered_at; page by id only.
        OR (
          p_cursor_delivered_at IS NULL
          AND p_cursor_id IS NOT NULL
          AND x.delivered_at IS NULL
          AND x.id < p_cursor_id
        )
      )
    ORDER BY x.delivered_at DESC NULLS LAST, x.id DESC
    LIMIT v_limit
  ) l ON true
  WHERE c.client_id = p_client_id
    AND c.organization_id = p_organization_id
  ORDER BY l.delivered_at DESC NULLS LAST, l.id DESC
  LIMIT v_limit;
END;
$fn$;

COMMENT ON FUNCTION public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid) IS
  'client_viewer mobile all-campaigns delivered list: campaigns-first LATERAL top-N. Includes NULL delivered_at (DESC NULLS LAST, id DESC). service_role only. Pair with idx_leads_campaign_delivered_at_live.';

REVOKE ALL ON FUNCTION public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid)
  TO service_role;

-- -----------------------------------------------------------------------------
-- AFTER APPLY 2
-- -----------------------------------------------------------------------------

SELECT p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'list_client_viewer_delivered_leads_page';
-- Expect: 1 row, security_definer = true

SELECT grantee, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name = 'list_client_viewer_delivered_leads_page'
ORDER BY grantee, privilege_type;
-- Expect: service_role EXECUTE only (no anon, no authenticated, no PUBLIC)

SELECT
  has_function_privilege(
    'anon',
    'public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid)',
    'EXECUTE'
  ) AS anon_execute,
  has_function_privilege(
    'authenticated',
    'public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid)',
    'EXECUTE'
  ) AS authenticated_execute,
  has_function_privilege(
    'service_role',
    'public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid)',
    'EXECUTE'
  ) AS service_role_execute;
-- Expect: anon_execute = false, authenticated_execute = false, service_role_execute = true

-- Body sanity: INCLUDE null delivered_at; DESC NULLS LAST; dated→null and null-tail cursors.
SELECT
  pg_get_functiondef(p.oid) LIKE '%DESC NULLS LAST%' AS orders_nulls_last,
  pg_get_functiondef(p.oid) LIKE '%OR x.delivered_at IS NULL%' AS dated_cursor_includes_nulls,
  pg_get_functiondef(p.oid) LIKE '%p_cursor_delivered_at IS NULL%'
    AND pg_get_functiondef(p.oid) LIKE '%AND x.delivered_at IS NULL%'
    AND pg_get_functiondef(p.oid) LIKE '%AND x.id < p_cursor_id%' AS has_null_tail_cursor_branch
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'list_client_viewer_delivered_leads_page';
-- Expect: all three true

-- -----------------------------------------------------------------------------
-- ROLLBACK (one statement per run; CONCURRENTLY for the index)
-- -----------------------------------------------------------------------------
-- DROP FUNCTION IF EXISTS public.list_client_viewer_delivered_leads_page(uuid, uuid, integer, timestamptz, uuid);
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_leads_campaign_delivered_at_live;
