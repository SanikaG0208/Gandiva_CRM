-- Proposed index for mobile / client_viewer leads list after join-filter fix (#88).
-- DO NOT apply inside a transaction — CONCURRENTLY cannot run in a transaction block.
-- Run each statement separately. Leave unapplied until reviewed.
--
-- EXPLAIN ANALYZE (2026-11-16) after replacing campaign UUID .in() with
--   campaigns!inner + campaigns.client_id = $clientId
--   + delivery_status = 'delivered' + ORDER BY delivered_at DESC LIMIT 21:
--
-- 7 Knots (~30k delivered across 503 campaigns):
--   Hash Join + Seq Scan on leads (org + delivery_status filter) → ~187 ms
--   → needs (1) below.
--
-- Small client (Jessie / ~1.5k delivered, 11 campaigns):
--   Nested Loop via idx_campaigns_client_id + idx_leads_org_campaign_created_live → ~43 ms
--   → no new index required.
--
-- Single campaign (7 Knots, one campaign_id):
--   Index Scan idx_leads_org_campaign_created_live → ~1.5 ms
--   → proposed (2) and (3) NOT needed (existing index already chosen).

-- ========== APPLY (one statement per run) ==========

-- (1) ONLY index needed: client_viewer all-campaigns delivered list sorted by delivered_at
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_org_delivery_delivered_at_live
  ON public.leads (organization_id, delivery_status, delivered_at DESC NULLS LAST, id DESC)
  WHERE lead_is_mark_as_deleted = false;

-- ========== ROLLBACK (one statement per run) ==========

DROP INDEX CONCURRENTLY IF EXISTS public.idx_leads_org_delivery_delivered_at_live;

-- ========== NOT RECOMMENDED (kept for history; do not apply) ==========
-- (2) idx_leads_org_campaign_delivery_delivered_at_live — redundant with
--     idx_leads_org_campaign_created_live for single-campaign tabs (~1.5 ms today).
-- (3) idx_leads_org_campaign_created_delivery_live — same; INCLUDE(delivery_status)
--     does not beat the existing org+campaign+created_at live partial index.
