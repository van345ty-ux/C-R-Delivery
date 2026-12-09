BEGIN;

CREATE TABLE public.customer_change_credit_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  note text CHECK (char_length(note) <= 250),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX customer_change_credit_customer_history_idx
  ON public.customer_change_credit_entries (customer_id, created_at DESC, id DESC);

ALTER TABLE public.customer_change_credit_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_change_credit_entries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.record_customer_change_credit(
  p_request_id uuid, p_customer_id uuid, p_amount_cents integer, p_note text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_entry public.customer_change_credit_entries%ROWTYPE;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  IF auth.uid() IS NULL OR public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_amount_cents IS NULL OR p_amount_cents <= 0
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles WHERE id = p_customer_id AND role = 'customer'
     ) THEN
    RAISE EXCEPTION 'Invalid customer credit' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.customer_change_credit_entries
    (request_id, customer_id, amount_cents, note, recorded_by)
  VALUES (p_request_id, p_customer_id, p_amount_cents, v_note, auth.uid())
  ON CONFLICT (request_id) DO NOTHING;

  SELECT * INTO STRICT v_entry
  FROM public.customer_change_credit_entries WHERE request_id = p_request_id;
  IF v_entry.customer_id IS DISTINCT FROM p_customer_id
     OR v_entry.amount_cents IS DISTINCT FROM p_amount_cents
     OR v_entry.note IS DISTINCT FROM v_note
     OR v_entry.recorded_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Credit request already used' USING ERRCODE = '22023';
  END IF;
  RETURN v_entry.id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_customer_change_credit(uuid, uuid, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_customer_change_credit(uuid, uuid, integer, text)
  TO authenticated;

COMMIT;
