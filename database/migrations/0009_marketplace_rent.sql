-- Allow FOR_RENT listings in addition to FOR_SALE and WANTED
ALTER TABLE public.marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_listing_type_check;

ALTER TABLE public.marketplace_listings
  ADD CONSTRAINT marketplace_listings_listing_type_check
  CHECK (listing_type IN ('FOR_SALE', 'FOR_RENT', 'WANTED'));
