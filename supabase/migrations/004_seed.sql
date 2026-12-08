-- Refilwe: seed the six public portfolio categories.
-- Run after 003_storage.sql.

insert into public.portfolio_categories (name, slug, description, display_order, active)
values
  ('Commercial',          'commercial',  'Advertising and brand work for broadcast, online and retail.', 1, true),
  ('Corporate',           'corporate',   'Company narration, presentations and internal communications.', 2, true),
  ('Educational',         'educational', 'E-learning, tutorials and instructional content.', 3, true),
  ('Documentary',         'documentary', 'Documentary and long form storytelling narration.', 4, true),
  ('IVR',                 'ivr',         'Telephone greetings, menus and on hold messaging.', 5, true),
  ('Other creative work', 'other',       'Character work and creative recordings outside the standard categories.', 6, true)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  display_order = excluded.display_order,
  active = excluded.active;
