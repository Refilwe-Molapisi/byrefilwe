-- ============================================================================
-- REFILWE | PHASE 3, SPRINT 4 | FILE 2 OF 2: 009_default_licences.sql
-- Default licence tiers for the audio shop: Personal, Standard Commercial and
-- Extended Commercial.
--
-- Run AFTER 008_commercial_audit_logs.sql. Safe to re-run: a tier is only
-- inserted when no active or inactive tier with the same name exists, so any
-- adjustments made in the database are never overwritten.
--
-- These rows are studio configuration, not prices etched in stone: edit
-- price_adjustment, territory and duration in the licences table (or here,
-- before running) to match the rate card. price_adjustment is added to a
-- product's base price to produce the tier price in ZAR.
--
-- The prohibited uses recorded here, including machine learning training and
-- voice cloning, are enforced in the licence snapshot that travels with every
-- order and in the plain terms section of the shop page.
-- ============================================================================

-- A. Personal -----------------------------------------------------------------
-- One creator, personal and very small commercial reach.

insert into public.licences (
  licence_name, licence_description, permitted_usage, prohibited_usage,
  permitted_media, territory, licence_duration, price_adjustment, active
)
select
  'Personal',
  'For one creator or sole trader publishing their own content under their own name.',
  'Use in one creator''s own videos, podcasts, online courses and social content; unlimited published projects; unlimited audience reach on the creator''s own channels.',
  'Resale or redistribution of the audio file itself; inclusion in templates, sample packs or stock libraries; client work on behalf of another brand; registration of the audio with a content identification system by anyone other than the licensee; machine learning training, dataset inclusion and voice or audio cloning of any kind.',
  'Online video, podcasts, e-learning, social media, personal websites',
  'Worldwide',
  'Perpetual',
  0,
  true
where not exists (
  select 1 from public.licences where licence_name = 'Personal'
);

-- B. Standard Commercial --------------------------------------------------------
-- One business, commercial reach.

insert into public.licences (
  licence_name, licence_description, permitted_usage, prohibited_usage,
  permitted_media, territory, licence_duration, price_adjustment, active
)
select
  'Standard Commercial',
  'For one business or organisation using the audio in its own commercial communication.',
  'Use across one business''s owned channels and paid advertising: website, social media, online and broadcast advertising, exhibitions, events and internal communication; unlimited published projects for that single business.',
  'Resale or redistribution of the audio file itself; inclusion in templates, sample packs or stock libraries; use by an agency on behalf of more than one client brand; sublicensing to third parties; machine learning training, dataset inclusion and voice or audio cloning of any kind.',
  'Online video, broadcast advertising, podcasts, e-learning, web, events and installations',
  'Worldwide',
  'Perpetual',
  900,
  true
where not exists (
  select 1 from public.licences where licence_name = 'Standard Commercial'
);

-- C. Extended Commercial ----------------------------------------------------------
-- Client work, products for resale and broad distribution.

insert into public.licences (
  licence_name, licence_description, permitted_usage, prohibited_usage,
  permitted_media, territory, licence_duration, price_adjustment, active
)
select
  'Extended Commercial',
  'For agencies, production companies and products distributed for sale.',
  'Everything in Standard Commercial, plus use in client work for one end client brand at a time, in paid apps and games, and in physical or digital products that are sold to the public with the audio embedded.',
  'Resale or redistribution of the audio file itself as an audio file; inclusion in templates, sample packs or stock libraries; use across more than one distinct client brand without a further licence; machine learning training, dataset inclusion and voice or audio cloning of any kind.',
  'All media including paid apps, games and products for sale, broadcast, cinema, web, events',
  'Worldwide',
  'Perpetual',
  2500,
  true
where not exists (
  select 1 from public.licences where licence_name = 'Extended Commercial'
);

-- Confirmation output: shows exactly which tiers exist after the run.
select licence_name, territory, licence_duration, price_adjustment, active
from public.licences
order by price_adjustment asc;
