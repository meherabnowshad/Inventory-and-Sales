-- IMS-19 | Purchase order numbers (PO-2026-000045)
-- The API asks the database for the next number, so two people creating a PO at the same moment
-- can never get the same one. Numbers can skip (a rolled-back create uses one up); that is allowed (spec Q19).

CREATE SEQUENCE IF NOT EXISTS purchase_order_number_seq
  AS integer MINVALUE 1 MAXVALUE 999999 NO CYCLE;

-- Continue after the highest number already stored (the seed orders PO-2026-000001 to 000003)
DO $$
DECLARE
  highest integer;
BEGIN
  SELECT COALESCE(MAX(substring(po_number FROM 9 FOR 6)::integer), 0)
    INTO highest
  FROM purchase_orders
  WHERE po_number ~ '^PO-[0-9]{4}-[0-9]{6}$';

  IF highest > 0 THEN
    PERFORM setval('purchase_order_number_seq', highest, true);
  END IF;
END $$;

-- 14 characters: "PO-" + year + "-" + 6 digits, the size of purchase_orders.po_number.
-- It skips a number that is already stored: on a new database the migration runs before the seed,
-- so the seed orders PO-2026-000001 to 000003 are inserted after the sequence was set
CREATE OR REPLACE FUNCTION next_purchase_order_number()
RETURNS text AS $$
DECLARE
  candidate text;
BEGIN
  LOOP
    candidate := 'PO-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('purchase_order_number_seq')::text, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM purchase_orders WHERE po_number = candidate);
  END LOOP;
  RETURN candidate;
END $$ LANGUAGE plpgsql;
