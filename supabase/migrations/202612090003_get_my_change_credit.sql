BEGIN;

CREATE OR REPLACE FUNCTION public.get_my_registered_change_credit()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(sum(e.amount_cents), 0)
  FROM public.customer_change_credit_entries AS e
  WHERE e.customer_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.get_my_registered_change_credit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_registered_change_credit() TO authenticated;

COMMIT;
