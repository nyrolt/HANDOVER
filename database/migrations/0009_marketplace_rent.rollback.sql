-- Rollback for 0009_marketplace_rent.sql
-- Fails safely if any FOR_RENT rows exist before restoring the stricter constraint.

ALTER TABLE public.marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_listing_type_check;

ALTER TABLE public.marketplace_listings
  ADD CONSTRAINT marketplace_listings_listing_type_check
  CHECK (listing_type IN ('FOR_SALE', 'WANTED'));
