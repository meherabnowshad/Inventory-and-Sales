-- IMS-19 | DOWN migration for 20261228000000_purchase_order_number_sequence
-- Prisma has no built-in "down", so this file undoes migration.sql by hand.
-- Run it with:  npx prisma db execute --file prisma/migrations/20261228000000_purchase_order_number_sequence/down.sql --schema prisma/schema.prisma

DROP FUNCTION IF EXISTS next_purchase_order_number();
DROP SEQUENCE IF EXISTS purchase_order_number_seq;

-- Also remove this migration's record so "prisma migrate deploy" re-applies it:
DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261228000000_purchase_order_number_sequence';
