-- update-33: Winter 2027. Six new cosmetic kinds; no grants, no changes to old prices, stock, orders, RLS or RPCs.
-- Run after update-32. Safe to repeat: existing rows are not overwritten.
begin;
insert into public.limited_kinds (kind, price, total, sort, buyable, event) values
  ('l_frost', 300, 120, 22, true, 'winter2027'),
  ('l_blizzard', 600, 80, 23, true, 'winter2027'),
  ('l_polar', 900, 50, 24, true, 'winter2027'),
  ('l_aurora', 1500, 30, 25, true, 'winter2027'),
  ('l_crystal', 2500, 15, 26, true, 'winter2027'),
  ('l_solstice', 4000, 5, 27, true, 'winter2027')
on conflict (kind) do nothing;
alter table public.profiles drop constraint if exists profiles_hidden_badges_check;
alter table public.profiles add constraint profiles_hidden_badges_check check (
  hidden_badges <@ array['creator', 'tester', 'bronze', 'silver', 'gold', 'plus', 'relay', 'donor', 'bro', 'moderator', 'senior', 'bee', 'football', 'premium', 'l_spark', 'l_owl', 'l_coffee', 'l_pond', 'l_bug', 'l_vibe', 'l_neon', 'l_comet', 'l_storm', 'l_ice', 'l_flame', 'l_ghost', 'l_diamond', 'l_eclipse', 'l_legend', 'l_astro', 'l_phoenix', 'l_emperor', 'l_hole', 'l_absolute', 'l_cinema', 'l_clover', 'l_horseshoe', 'l_dice', 'l_burmalda', 'l_jackpot', 'l_luck', 'l_frost', 'l_blizzard', 'l_polar', 'l_aurora', 'l_crystal', 'l_solstice']::text[]
  and coalesce(array_length(hidden_badges, 1), 0) <= 51);
commit;
