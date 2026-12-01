-- S-01: Remove client_viewer from org-wide command-role SELECT policies on
-- leads and campaigns. Clients keep *_client_viewer_client_scope (and email
-- override) policies. Internal command roles unchanged.
-- Confirmed on live 2026-11-15 (pg_policies). APPLIED to live 2026-11-15 via SQL editor
-- (client_viewer test user: 21 -> 1 visible clients; admin unchanged 627/21/61070).

DROP POLICY IF EXISTS "campaigns_select_command_roles" ON public.campaigns;
CREATE POLICY "campaigns_select_command_roles" ON public.campaigns FOR SELECT
  USING (
    organization_id = (SELECT public.get_my_organization_id())
    AND (
      public.is_org_command_role((SELECT auth.uid()), 'internal_operator')
      OR public.is_org_command_role((SELECT auth.uid()), 'internal_admin')
    )
  );

DROP POLICY IF EXISTS "leads_select_command_roles" ON public.leads;
CREATE POLICY "leads_select_command_roles" ON public.leads FOR SELECT
  USING (
    organization_id = (SELECT public.get_my_organization_id())
    AND (
      public.is_org_command_role((SELECT auth.uid()), 'internal_operator')
      OR public.is_org_command_role((SELECT auth.uid()), 'internal_admin')
    )
  );
