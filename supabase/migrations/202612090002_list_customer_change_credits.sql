BEGIN;

CREATE OR REPLACE FUNCTION public.list_customer_change_credits()
RETURNS TABLE(customer_id uuid, registered_cents bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT e.customer_id, sum(e.amount_cents)
    FROM public.customer_change_credit_entries AS e
    GROUP BY e.customer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_customer_change_credits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_customer_change_credits() TO authenticated;

COMMIT;
