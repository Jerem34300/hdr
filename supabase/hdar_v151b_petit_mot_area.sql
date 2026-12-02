-- v151b : la carte des petits mots ne casse pas pour un visiteur dont la session n'est pas encore liée (self_id lève une exception).
create or replace function public.hdar_petit_mots_area(p_s double precision, p_w double precision, p_n double precision, p_e double precision)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s text;
begin
  begin s := hdar.self_id(); exception when others then s := null; end; -- visiteur pas encore lié : la carte reste lisible
  if p_s is null or p_n - p_s > 3 or p_e - p_w > 4 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.user_id, 'pseudo', x.pseudo, 'age', x.age, 'body', x.body,
      'lat', x.lat, 'lng', x.lng, 'online', x.online, 'mins', x.mins, 'mine', x.user_id = coalesce(s, ''))) from (
    select m.user_id, p.pseudo, p.age, m.body, m.lat, m.lng,
      coalesce(p.visible_until > now(), false) online,
      greatest(0, floor(extract(epoch from now() - m.created_at) / 60))::int mins
    from hdar.petit_mots m join hdar.profiles p on p.user_id = m.user_id and p.profile_at is not null
    where m.enabled and not m.hidden and m.expires_at > now()
      and m.lat between p_s and p_n and m.lng between p_w and p_e
      and not exists (select 1 from hdar.bans b where b.user_id = m.user_id and b.active)
      and (s is null or m.user_id = s or not hdar.is_blocked(s, m.user_id))
    order by coalesce(p.visible_until > now(), false) desc, p.updated_at desc
    limit 150) x), '[]'::jsonb);
end $$;
