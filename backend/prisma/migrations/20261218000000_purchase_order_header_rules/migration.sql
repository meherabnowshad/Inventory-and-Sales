-- IMS-18.03 | Purchase order header rules

-- This constraint fails with a clear check-violation error if a blank po_number
-- already exists. Before applying, this pre-check must return no rows:
-- SELECT id FROM purchase_orders WHERE btrim(po_number) = '';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'purchase_orders_po_number_not_blank'
      AND conrelid = '"purchase_orders"'::regclass
  ) THEN
    ALTER TABLE "purchase_orders"
      ADD CONSTRAINT "purchase_orders_po_number_not_blank"
      CHECK (btrim("po_number") <> '');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION purchase_orders_final_header_guard()
RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'DRAFT'
     AND (NEW.supplier_id, NEW.order_date, NEW.expected_date, NEW.po_number)
         IS DISTINCT FROM
         (OLD.supplier_id, OLD.order_date, OLD.expected_date, OLD.po_number) THEN
    RAISE EXCEPTION
      'Purchase order header fields can only be changed while the order is DRAFT (order % is %)',
      OLD.po_number, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS purchase_orders_final_header_guard ON "purchase_orders";
CREATE TRIGGER purchase_orders_final_header_guard
  BEFORE UPDATE OF supplier_id, order_date, expected_date, po_number ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_final_header_guard();
