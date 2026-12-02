-- v152 : on place ou on déplace son petit mot sur la carte, dans un rayon
-- configurable autour de soi (10 km par défaut). Ce rayon se calcule depuis
-- la géolocalisation, ou depuis le pin manuel si elle est refusée.
-- Ce n'est pas « changer sa position » : c'est l'emplacement du mot.
-- Le flou (500 m, 2 km dans les pays à risque) s'applique à l'emplacement
-- choisi. Modifier le texte sans déplacer le mot conserve la date de départ,
-- la fin (30 jours, jamais prolongée) et l'emplacement déjà flouté.
-- À appliquer en même temps que le front qui envoie p_here_* / p_move.
-- Ne pas appliquer avant le déploiement du site.

create or replace function hdar.petit_mot_max_m() returns int
language sql immutable set search_path = '' as $$
  select 10000
$$;

create or replace function hdar.petit_mot_dist_m(alat double precision, alng double precision, blat double precision, blng double precision)
returns double precision
language sql immutable set search_path = '' as $$
  select 6371000 * 2 * asin(sqrt(least(1,
    sin(radians(blat - alat) / 2) ^ 2
    + cos(radians(alat)) * cos(radians(blat)) * sin(radians(blng - alng) / 2) ^ 2
  )))
$$;
revoke execute on function hdar.petit_mot_max_m(), hdar.petit_mot_dist_m(double precision, double precision, double precision, double precision)
  from public, anon, authenticated;

drop function if exists public.hdar_petit_mot_save(text, double precision, double precision, text, boolean);

create or replace function public.hdar_petit_mot_save(
  p_body text,
  p_lat double precision,
  p_lng double precision,
  p_cc text default null,
  p_risk boolean default false,
  p_here_lat double precision default null,
  p_here_lng double precision default null,
  p_move boolean default false
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare s text := hdar.self_id(); b text := regexp_replace(trim(coalesce(p_body, '')), '\s+', ' ', 'g');
  cur hdar.petit_mots; r int; bl record; here_ok boolean; has_cur boolean;
  max_m int := hdar.petit_mot_max_m();
begin
  if s is null then raise exception 'Crée ton profil pour poser un petit mot'; end if;
  if exists (select 1 from hdar.bans x where x.user_id = s and x.active) then raise exception 'Action impossible'; end if;
  perform hdar.require_profile(s);
  perform hdar.rate_check(s, 'petitmot', 20, interval '1 hour');
  if char_length(b) < 3 then raise exception 'Écris au moins quelques mots'; end if;
  if char_length(b) > 80 then raise exception '80 caractères au maximum'; end if;
  if not hdar.petit_mot_ok(b) then raise exception 'Ce petit mot contient des mots refusés'; end if;
  select * into cur from hdar.petit_mots where user_id = s;
  has_cur := found;
  -- Modifier seulement le texte : on ne touche pas à l'emplacement ni aux dates.
  if has_cur and cur.expires_at > now() and not coalesce(p_move, false) then
    update hdar.petit_mots set body = b, updated_at = now() where user_id = s returning * into cur;
    return hdar.petit_mot_json(cur);
  end if;
  if p_lat is null or p_lng is null or p_lat not between -85 and 85 or p_lng not between -180 and 180 then
    raise exception 'Position invalide';
  end if;
  here_ok := p_here_lat is not null and p_here_lng is not null
    and p_here_lat between -85 and 85 and p_here_lng between -180 and 180;
  -- Ancien client sans p_here_* : on prend l'emplacement choisi comme point d'ancrage (le rayon est alors respecté).
  if not here_ok then
    p_here_lat := p_lat; p_here_lng := p_lng;
  elsif hdar.petit_mot_dist_m(p_here_lat, p_here_lng, p_lat, p_lng) > max_m then
    raise exception 'Ton petit mot reste autour de toi, dans un rayon de % km.', (max_m / 1000);
  end if;
  r := case when coalesce(p_risk, false) or hdar.petit_mot_risk(p_cc) then 2000 else 500 end;
  select * into bl from hdar.petit_mot_blur(p_lat, p_lng, r);
  if has_cur and cur.expires_at > now() then
    update hdar.petit_mots set body = b, lat = bl.lat, lng = bl.lng, radius_m = r, updated_at = now()
      where user_id = s returning * into cur;
    return hdar.petit_mot_json(cur);
  end if;
  perform hdar.rate_check(s, 'petitmot_new', 3, interval '24 hours');
  delete from hdar.petit_mots where user_id = s;
  insert into hdar.petit_mots (user_id, body, lat, lng, radius_m, expires_at)
    values (s, b, bl.lat, bl.lng, r, now() + interval '30 days') returning * into cur;
  return hdar.petit_mot_json(cur);
end $$;

revoke execute on function public.hdar_petit_mot_save(text, double precision, double precision, text, boolean, double precision, double precision, boolean)
  from public, anon;
grant execute on function public.hdar_petit_mot_save(text, double precision, double precision, text, boolean, double precision, double precision, boolean)
  to authenticated;
