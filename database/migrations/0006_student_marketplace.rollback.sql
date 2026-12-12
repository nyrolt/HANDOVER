-- Rollback for 0006_student_marketplace.sql
-- WARNING: Destructive rollback — drops student marketplace tables.

DROP INDEX IF EXISTS public.idx_marketplace_inquiries_listing_created;
DROP TABLE IF EXISTS public.marketplace_inquiries;

DROP INDEX IF EXISTS public.idx_marketplace_listings_inst_status_created;
DROP TABLE IF EXISTS public.marketplace_listings;
