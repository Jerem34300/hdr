-- v153 : les petits mots restent visibles quand on dézoome (région, France, monde).
-- hdar_petit_mots_area refuse une fenêtre de plus de 3° x 4° (et plafonne à 150 lignes) : parfait pour une ville,
-- vide pour une carte dézoomée. Cette RPC regroupe par cases d'une grille (p_cell, en degrés) et renvoie
-- au plus 250 groupes, jamais une ligne par personne : compteur + un représentant (en ligne d'abord).
-- Les positions sont déjà floutées (500 m / 2 km) ; la moyenne d'un groupe ne révèle rien de plus.
-- Mêmes règles que hdar_petit_mots_area : actif, non masqué, non expiré, profil requis côté auteur,
-- pas de ban, blocages respectés, lisible par un visiteur dont la session n'est pas encore liée.
-- Additive : aucune fonction existante n'est modifiée, aucun changement de table. À appliquer avec le front.

create or replace function public.hdar_petit_mots_clusters(
  p_s double precision, p_w double precision, p_n double precision, p_e double precision, p_cell double precision
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s text; c double precision;
begin
  begin s := hdar.self_id(); exception when others then s := null; end;
  if p_s is null or p_w is null or p_n is null or p_e is null or p_cell is null then return '[]'::jsonb; end if;
  c := least(30::double precision, greatest(0.02::double precision, p_cell));
  p_s := greatest(-90::double precision, least(p_s, p_n));
  p_n := least(90::double precision, greatest(p_s, p_n));
  p_w := greatest(-180::double precision, least(p_w, p_e));
  p_e := least(180::double precision, greatest(p_w, p_e));
  return coalesce((
    with base as (
      select m.user_id, p.pseudo, p.age, m.body, m.lat, m.lng,
        coalesce(p.visible_until > now(), false) online,
        greatest(0, floor(extract(epoch from now() - m.created_at) / 60))::int mins,
        (m.user_id = coalesce(s, '')) mine,
        floor((m.lat + 90) / c)::int gy, floor((m.lng + 180) / c)::int gx,
        p.updated_at pu
      from hdar.petit_mots m join hdar.profiles p on p.user_id = m.user_id and p.profile_at is not null
      where m.enabled and not m.hidden and m.expires_at > now()
        and m.lat between p_s and p_n and m.lng between p_w and p_e
        and not exists (select 1 from hdar.bans b where b.user_id = m.user_id and b.active)
        and (s is null or m.user_id = s or not hdar.is_blocked(s, m.user_id))
    ), rep as (
      select distinct on (gy, gx) * from base order by gy, gx, mine desc, online desc, pu desc nulls last
    ), agg as (
      select gy, gx, count(*)::int n, avg(lat) alat, avg(lng) alng, count(*) filter (where online)::int n_online
      from base group by gy, gx
    )
    select jsonb_agg(jsonb_build_object('id', r.user_id, 'pseudo', r.pseudo, 'age', r.age, 'body', r.body,
        'lat', case when a.n = 1 then r.lat else a.alat end, 'lng', case when a.n = 1 then r.lng else a.alng end,
        'online', r.online, 'mins', r.mins, 'mine', exists (select 1 from base b where b.gy = r.gy and b.gx = r.gx and b.mine),
        'n', a.n, 'n_online', a.n_online) order by a.n desc, r.online desc)
    from (select * from rep) r join agg a on a.gy = r.gy and a.gx = r.gx
  ), '[]'::jsonb);
end $$;

revoke execute on function public.hdar_petit_mots_clusters(double precision, double precision, double precision, double precision, double precision)
  from public, anon;
grant execute on function public.hdar_petit_mots_clusters(double precision, double precision, double precision, double precision, double precision)
  to authenticated;
