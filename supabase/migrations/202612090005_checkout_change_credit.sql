BEGIN;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS change_credit_used numeric(12,2)
  NOT NULL DEFAULT 0 CHECK (change_credit_used >= 0);
ALTER TABLE public.order_quotes ADD COLUMN change_credit_used numeric(12,2)
  NOT NULL DEFAULT 0 CHECK (change_credit_used >= 0);

CREATE TABLE IF NOT EXISTS public.customer_change_credit_debits (
  order_id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_change_credit_debits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_change_credit_debits FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS change_credit_debits_customer_idx
  ON public.customer_change_credit_debits(customer_id);

CREATE FUNCTION public.prepare_order_quote_with_credit(
  p_request_id uuid, p_items jsonb, p_delivery_type text, p_payment_method text,
  p_city_name text, p_coupon_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_result jsonb;
  v_credit numeric(12,2);
  v_quote public.order_quotes%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  LOCK TABLE public.customer_change_credit_entries, public.customer_change_credit_debits
    IN SHARE ROW EXCLUSIVE MODE;
  v_result := public.prepare_order_quote_with_access(
    p_request_id, p_items, p_delivery_type, p_payment_method, p_city_name, p_coupon_id);
  IF NOT coalesce((v_result->>'created')::boolean, false) THEN RETURN v_result; END IF;

  SELECT least((v_result->'quote'->>'total')::numeric, greatest(0,
    coalesce((SELECT sum(amount_cents) / 100.0 FROM public.customer_change_credit_entries WHERE customer_id = v_user), 0)
    - coalesce((SELECT sum(amount_cents) / 100.0 FROM public.customer_change_credit_debits WHERE customer_id = v_user), 0)
    - coalesce((SELECT sum(change_credit_used) FROM public.order_quotes
        WHERE user_id = v_user AND consumed_at IS NULL AND expires_at > clock_timestamp()), 0)
  )) INTO v_credit;

  UPDATE public.order_quotes SET total = total - v_credit, change_credit_used = v_credit
    WHERE id = p_request_id AND user_id = v_user RETURNING * INTO STRICT v_quote;
  RETURN jsonb_build_object('quote', to_jsonb(v_quote), 'created', true);
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_order_quote_with_credit(uuid,jsonb,text,text,text,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_order_quote_with_credit(uuid,jsonb,text,text,text,uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_quoted_order_once(p_quote_id uuid, p_order jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $submit$
DECLARE
  v_user_id uuid := auth.uid();
  v_quote public.order_quotes%ROWTYPE;
  v_input public.orders%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR p_quote_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user and quote ID are required' USING ERRCODE = '42501';
  END IF;

  LOCK TABLE public.customer_change_credit_entries, public.customer_change_credit_debits
    IN SHARE ROW EXCLUSIVE MODE;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_quote_id::text, 0));
  SELECT * INTO v_quote FROM public.order_quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND OR v_quote.user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Quote is not accessible to this user' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.orders
    WHERE client_request_id = p_quote_id AND user_id = v_user_id;
  IF FOUND THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'created', false);
  END IF;

  IF (v_quote.payment_method = 'cash' OR v_quote.change_credit_used > 0) AND v_quote.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Quote expired; request a new quote' USING ERRCODE = '22023';
  END IF;
  IF v_quote.change_credit_used > 0 AND v_quote.change_credit_used * 100 >
    coalesce((SELECT sum(amount_cents) FROM public.customer_change_credit_entries WHERE customer_id = v_user_id), 0)
    - coalesce((SELECT sum(amount_cents) FROM public.customer_change_credit_debits WHERE customer_id = v_user_id), 0)
  THEN
    RAISE EXCEPTION 'Crédito de troco insuficiente para confirmar a cotação' USING ERRCODE = '22023';
  END IF;
  v_input := jsonb_populate_record(NULL::public.orders, p_order);
  IF v_quote.delivery_type = 'delivery' AND nullif(btrim(v_input.address), '') IS NULL THEN
    RAISE EXCEPTION 'Delivery address is required' USING ERRCODE = '22023';
  END IF;
  IF v_quote.payment_method <> 'cash' AND v_input.change_for IS NOT NULL THEN
    RAISE EXCEPTION 'Change is allowed only for cash' USING ERRCODE = '22023';
  END IF;
  IF v_quote.payment_method = 'cash' AND v_input.change_for IS NOT NULL
     AND v_input.change_for < v_quote.total THEN
    RAISE EXCEPTION 'Change amount is below the order total' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.orders (
    client_request_id, user_id, items, total, delivery_fee, delivery_type,
    payment_method, address, status, customer_name, customer_phone,
    coupon_used, change_for, sushi_egg_delivery_day, change_credit_used
  ) VALUES (
    p_quote_id, v_user_id, v_quote.items, v_quote.total, v_quote.delivery_fee,
    v_quote.delivery_type, v_quote.payment_method,
    CASE WHEN v_quote.delivery_type='delivery' THEN btrim(v_input.address) ELSE NULL END,
    'Pedido recebido', v_input.customer_name, v_input.customer_phone,
    v_quote.coupon_code, v_input.change_for, v_input.sushi_egg_delivery_day, v_quote.change_credit_used
  ) RETURNING * INTO v_order;

  IF v_quote.change_credit_used > 0 THEN
    INSERT INTO public.customer_change_credit_debits(order_id, customer_id, amount_cents)
      VALUES (v_order.id, v_user_id, (v_quote.change_credit_used * 100)::integer);
  END IF;

  UPDATE public.order_quotes SET consumed_at = clock_timestamp()
  WHERE id = p_quote_id;
  RETURN jsonb_build_object('order', to_jsonb(v_order), 'created', true);
END;
$submit$;

ALTER FUNCTION public.submit_quoted_order_once(uuid,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_quoted_order_once(uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_quoted_order_once(uuid,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
