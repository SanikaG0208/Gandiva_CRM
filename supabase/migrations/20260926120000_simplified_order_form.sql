

ALTER TABLE public.simplified_leads
  -- Customer
  ADD COLUMN IF NOT EXISTS customer_type         text,
  ADD COLUMN IF NOT EXISTS pan                   text,
  ADD COLUMN IF NOT EXISTS billing_address       text,
  -- Contacts (free text: "Name, email, phone")
  ADD COLUMN IF NOT EXISTS billing_contact       text,
  ADD COLUMN IF NOT EXISTS operations_contact    text,
  ADD COLUMN IF NOT EXISTS legal_contact         text,
  -- Who signs for the client
  ADD COLUMN IF NOT EXISTS signer_name           text,
  ADD COLUMN IF NOT EXISTS signer_designation    text,
  ADD COLUMN IF NOT EXISTS signer_email          text,
  ADD COLUMN IF NOT EXISTS signer_phone          text,
  -- Plan
  ADD COLUMN IF NOT EXISTS plan_type             text CHECK (plan_type IS NULL OR plan_type IN ('owners', 'hotels')),
  ADD COLUMN IF NOT EXISTS plan_quantity         integer CHECK (plan_quantity IS NULL OR plan_quantity >= 0),
  ADD COLUMN IF NOT EXISTS billing_cycle         text CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'annual')),
  ADD COLUMN IF NOT EXISTS users_limit           integer CHECK (users_limit IS NULL OR users_limit >= 0),
  ADD COLUMN IF NOT EXISTS setup_note            text,
  -- Order form identity (assigned the first time the form is downloaded)
  ADD COLUMN IF NOT EXISTS order_number          text,
  ADD COLUMN IF NOT EXISTS order_date            date;

CREATE UNIQUE INDEX IF NOT EXISTS uq_simplified_leads_org_order_number
  ON public.simplified_leads(organization_id, order_number)
  WHERE order_number IS NOT NULL;

-- Per-organization, per-month counter behind the order number.
CREATE TABLE IF NOT EXISTS public.simplified_order_counters (
  organization_id uuid    NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  period          text    NOT NULL,           -- YYYYMM
  last_number     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, period)
);

-- No policies on purpose: only the service role (via next_simplified_order_number) touches it.
ALTER TABLE public.simplified_order_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_simplified_order_number(p_org uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period text := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMM');
  v_number integer;
BEGIN
  INSERT INTO public.simplified_order_counters AS c (organization_id, period, last_number)
  VALUES (p_org, v_period, 1)
  ON CONFLICT (organization_id, period)
  DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number INTO v_number;

  RETURN 'SM-SA-' || v_period || '-' || lpad(v_number::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_simplified_order_number(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_simplified_order_number(uuid) TO service_role;
