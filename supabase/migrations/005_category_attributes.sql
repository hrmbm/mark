-- ============================================================================
-- OMNI MARKETPLACE
-- Migration 005: Category-Specific Marketplace Attributes (JSONB)
-- ============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;
