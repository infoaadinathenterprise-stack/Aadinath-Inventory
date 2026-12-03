-- ============================================================================
--  36_product_delete_tracking.sql  —  remember who/when/how-much on delete.
--  ADDITIVE and SAFE to run on a live database: only adds nullable columns.
--
--  Why: deleting a product soft-deletes it (active_status = false) and clears
--  its stock_by_location rows. Until now nothing recorded WHO deleted it, WHEN,
--  or HOW MUCH stock it had at the time — so the Catalogue "Deleted products"
--  view had nothing to show. These columns are filled in from the app's delete
--  actions going forward; products deleted before this show them as empty.
-- ============================================================================

alter table public.products add column if not exists deleted_at  timestamptz;
alter table public.products add column if not exists deleted_by  text;
alter table public.products add column if not exists deleted_qty integer;

-- To undo:
--   alter table public.products drop column if exists deleted_at;
--   alter table public.products drop column if exists deleted_by;
--   alter table public.products drop column if exists deleted_qty;
