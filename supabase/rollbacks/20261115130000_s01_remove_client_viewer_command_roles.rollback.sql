-- ROLLBACK for 20261115130000_s01_remove_client_viewer_command_roles.sql
-- Recreates the LIVE policies exactly as confirmed 2026-11-15 (with client_viewer).
-- Run only if the forward migration must be undone. Prefer staging first.

DROP POLICY IF EXISTS "campaigns_select_command_roles" ON public.campaigns;
CREATE POLICY "campaigns_select_command_roles" ON public.campaigns FOR SELECT
  USING (
    (organization_id = ( SELECT get_my_organization_id() AS get_my_organization_id))
    AND (
      is_org_command_role(( SELECT auth.uid() AS uid), 'internal_operator'::text)
      OR is_org_command_role(( SELECT auth.uid() AS uid), 'internal_admin'::text)
      OR is_org_command_role(( SELECT auth.uid() AS uid), 'client_viewer'::text)
    )
  );

DROP POLICY IF EXISTS "leads_select_command_roles" ON public.leads;
CREATE POLICY "leads_select_command_roles" ON public.leads FOR SELECT
  USING (
    (organization_id = ( SELECT get_my_organization_id() AS get_my_organization_id))
    AND (
      is_org_command_role(( SELECT auth.uid() AS uid), 'internal_operator'::text)
      OR is_org_command_role(( SELECT auth.uid() AS uid), 'internal_admin'::text)
      OR is_org_command_role(( SELECT auth.uid() AS uid), 'client_viewer'::text)
    )
  );
