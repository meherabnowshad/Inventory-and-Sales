-- IMS-18 part 1 | Purchase order status and total rules

CREATE OR REPLACE FUNCTION purchase_orders_status_transition_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     OR NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('ORDERED', 'CANCELLED'))
       OR (OLD.status = 'ORDERED' AND NEW.status IN ('RECEIVED', 'CANCELLED'))
     ) THEN
    RAISE EXCEPTION 'Invalid purchase order status change: % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS purchase_orders_status_transition_guard ON "purchase_orders";
CREATE TRIGGER purchase_orders_status_transition_guard
  BEFORE UPDATE OF status ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_status_transition_guard();

CREATE OR REPLACE FUNCTION purchase_orders_zero_total()
RETURNS trigger AS $$
BEGIN
  NEW.total := 0;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS purchase_orders_zero_total_before_insert ON "purchase_orders";
CREATE TRIGGER purchase_orders_zero_total_before_insert
  BEFORE INSERT ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_zero_total();

CREATE OR REPLACE FUNCTION purchase_order_lines_recompute_total()
RETURNS trigger AS $$
DECLARE
  old_po_id BIGINT;
  new_po_id BIGINT;
  affected_po_id BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_po_id := OLD.po_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_po_id := NEW.po_id;
  END IF;

  -- Lock affected headers in ID order so concurrent line changes serialize
  -- without taking the locks in opposite orders when a line moves between POs.
  FOR affected_po_id IN
    SELECT p.id
    FROM "purchase_orders" AS p
    WHERE p.id IN (old_po_id, new_po_id)
    ORDER BY p.id
    FOR UPDATE
  LOOP
    UPDATE "purchase_orders" AS p
    SET total = COALESCE(
      (SELECT SUM(pol.line_total)
       FROM "purchase_order_lines" AS pol
       WHERE pol.po_id = affected_po_id),
      0
    )
    WHERE p.id = affected_po_id;
  END LOOP;

  -- A cascading line delete can outlive its parent row; absent headers are skipped above.
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS purchase_order_lines_recompute_total_after_change ON "purchase_order_lines";
CREATE TRIGGER purchase_order_lines_recompute_total_after_change
  AFTER INSERT OR UPDATE OR DELETE ON "purchase_order_lines"
  FOR EACH ROW EXECUTE FUNCTION purchase_order_lines_recompute_total();

-- Remove a previously installed guard before backfill so rerunning this file works.
DROP TRIGGER IF EXISTS purchase_orders_total_guard ON "purchase_orders";

-- Refresh every stored total before installing the client-write guard.
UPDATE "purchase_orders" AS p
SET total = COALESCE(
  (SELECT SUM(pol.line_total)
   FROM "purchase_order_lines" AS pol
   WHERE pol.po_id = p.id),
  0
);

CREATE OR REPLACE FUNCTION purchase_orders_total_guard()
RETURNS trigger AS $$
BEGIN
  -- A direct UPDATE reaches this trigger at depth 1. The line-row trigger is
  -- already active when it updates a PO total, so that nested update is depth 2.
  IF pg_trigger_depth() = 1 AND NEW.total IS DISTINCT FROM OLD.total THEN
    RAISE EXCEPTION 'purchase_orders.total is maintained from purchase_order_lines'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER purchase_orders_total_guard
  BEFORE UPDATE OF total ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_total_guard();

-- PostgreSQL serializes concurrent updates to the PO row. A waiting second
-- ORDERED -> RECEIVED update sees RECEIVED and is rejected by the transition guard.
