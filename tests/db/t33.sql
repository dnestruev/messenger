\set ON_ERROR_STOP 1
begin;
do $$ begin
  if (select count(*) from public.limited_kinds where event='winter2027') <> 6 then raise exception 'wrong winter count'; end if;
  if (select count(*) from public.limited_kinds where event is distinct from 'winter2027') <> 27 then raise exception 'old catalog changed'; end if;
  if exists (select 1 from public.limited_items where kind in (select kind from public.limited_kinds where event='winter2027')) then raise exception 'unexpected grant'; end if;
end $$;
insert into auth.users (id, raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111', '{"username":"winteralice"}'),
 ('22222222-2222-2222-2222-222222222222', '{"username":"winterboss"}');
update public.profiles set role='creator' where username='winterboss';
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',true);
do $$ begin
  if (select count(*) from public.limited_catalog() where kind in ('l_frost','l_blizzard','l_polar','l_aurora','l_crystal','l_solstice')) <> 6 then raise exception 'catalog unavailable'; end if;
end $$;
select public.limited_order('l_frost',null,'test-only confirmation') as oid \gset
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',true);
select public.limited_decide(:oid,true);
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',true);
update public.profiles set hidden_badges=array['l_frost','l_absolute'] where id=auth.uid();
do $$ begin
  if not exists (select 1 from public.limited_mine() where kind='l_frost' and serial=1) then raise exception 'winter item not granted'; end if;
  if not exists (select 1 from public.profiles where id=auth.uid() and hidden_badges @> array['l_frost','l_absolute']) then raise exception 'hidden badges failed'; end if;
end $$;
rollback;
