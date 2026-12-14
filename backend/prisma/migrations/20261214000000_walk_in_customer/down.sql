-- IMS-16 | DOWN migration for 20261214000000_walk_in_customer
-- Removes the Walk-in row only while no invoice uses it.
DELETE FROM "customers" c
WHERE c."is_walk_in"
  AND NOT EXISTS (SELECT 1 FROM "sales_invoices" s WHERE s."customer_id" = c."id");
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261214000000_walk_in_customer';