-- Phase 14: one-transaction POS checkout.
-- OPTIONAL but recommended. Run in the Supabase SQL editor (needs phase3 and phase5 applied first).
-- Until it is run the server keeps using the old step-by-step checkout with in-code rollback, so
-- there is no deploy-order problem. Once it exists, the sale header, items, product stock and
-- ingredient batches are written in ONE transaction: any failure undoes everything, even a crash.
CREATE OR REPLACE FUNCTION public.pos_checkout(
  p_sale JSONB,          -- sales columns
  p_items JSONB,         -- [{product_id, quantity, unit_price, cup_size, add_ons[], discount_percent, notes, modifiers}]
  p_products JSONB,      -- [{product_id, qty}] stock-tracked products to deduct
  p_ingredients JSONB,   -- [{ingredient_id, qty}] raw materials to deduct, oldest-expiry-first
  p_today DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Manila')::date
) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
  v_sale public.sales;
  r RECORD;
  v_new NUMERIC;
  v_res JSONB;
  v_prod JSONB := '[]'::jsonb;
  v_ing JSONB := '[]'::jsonb;
BEGIN
  INSERT INTO public.sales (
    total_amount, payment_method, staff_id, receipt_number, discount_amount, tax_amount, status,
    payment_status, amount_received, change_amount, transaction_reference, notes, order_type
  )
  SELECT total_amount, payment_method, staff_id, receipt_number, COALESCE(discount_amount, 0), COALESCE(tax_amount, 0),
         status, payment_status, amount_received, COALESCE(change_amount, 0), COALESCE(transaction_reference, ''),
         COALESCE(notes, ''), COALESCE(order_type, 'DINE_IN')
  FROM jsonb_to_record(p_sale) AS x(
    total_amount NUMERIC, payment_method TEXT, staff_id UUID, receipt_number TEXT, discount_amount NUMERIC,
    tax_amount NUMERIC, status TEXT, payment_status TEXT, amount_received NUMERIC, change_amount NUMERIC,
    transaction_reference TEXT, notes TEXT, order_type TEXT
  )
  RETURNING * INTO v_sale;

  INSERT INTO public.sale_items (sale_id, product_id, quantity, unit_price, cup_size, add_ons, discount_percent, notes, modifiers)
  SELECT v_sale.id, product_id, quantity, unit_price, cup_size, COALESCE(add_ons, ARRAY[]::TEXT[]),
         COALESCE(discount_percent, 0), COALESCE(notes, ''), modifiers
  FROM jsonb_to_recordset(p_items) AS x(
    product_id UUID, quantity NUMERIC, unit_price NUMERIC, cup_size TEXT, add_ons TEXT[],
    discount_percent NUMERIC, notes TEXT, modifiers JSONB
  );

  FOR r IN SELECT * FROM jsonb_to_recordset(COALESCE(p_products, '[]'::jsonb)) AS x(product_id UUID, qty NUMERIC) LOOP
    UPDATE public.products
       SET stock_quantity = round(COALESCE(stock_quantity, 0) - r.qty, 6)
     WHERE id = r.product_id AND COALESCE(stock_quantity, 0) + 0.000001 >= r.qty
    RETURNING stock_quantity INTO v_new;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insufficient stock for a product in this order.' USING ERRCODE = 'PT409';
    END IF;
    v_prod := v_prod || jsonb_build_object('product_id', r.product_id, 'newStock', v_new);
  END LOOP;

  FOR r IN SELECT * FROM jsonb_to_recordset(COALESCE(p_ingredients, '[]'::jsonb)) AS x(ingredient_id UUID, qty NUMERIC) LOOP
    v_res := public.inv_deduct_fefo(r.ingredient_id, r.qty, FALSE, FALSE, NULL, p_today);
    v_ing := v_ing || jsonb_build_object(
      'ingredient_id', r.ingredient_id,
      'deductedBatches', v_res->'deductedBatches',
      'newTotalStock', v_res->'newTotalStock'
    );
  END LOOP;

  RETURN jsonb_build_object('sale', to_jsonb(v_sale), 'products', v_prod, 'ingredients', v_ing);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_checkout(JSONB, JSONB, JSONB, JSONB, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_checkout(JSONB, JSONB, JSONB, JSONB, DATE) TO service_role;
