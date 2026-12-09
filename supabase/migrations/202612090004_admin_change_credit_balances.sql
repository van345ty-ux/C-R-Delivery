BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_change_credit_debits (
  order_id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_change_credit_debits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_change_credit_debits FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.list_customer_change_credit_balances()
RETURNS TABLE(customer_id uuid, registered_cents bigint, used_cents bigint, available_cents bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    WITH credits AS (
      SELECT e.customer_id, sum(e.amount_cents) AS cents
      FROM public.customer_change_credit_entries AS e GROUP BY e.customer_id
    ), debits AS (
      SELECT d.customer_id, sum(d.amount_cents) AS cents
      FROM public.customer_change_credit_debits AS d GROUP BY d.customer_id
    )
    SELECT c.customer_id, c.cents, coalesce(d.cents, 0),
           greatest(0, c.cents - coalesce(d.cents, 0))
    FROM credits AS c LEFT JOIN debits AS d ON d.customer_id = c.customer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_customer_change_credit_balances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_customer_change_credit_balances() TO authenticated;

COMMIT;
