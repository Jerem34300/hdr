-- v151 : « Petit mot » — une phrase par personne sur la carte, visible même hors ligne, qui mène au profil.
-- Règles : 30 jours au maximum (jamais prolongé, même si la personne revient ou modifie son texte),
-- interrupteur « affiché sur la carte », retrait d'un geste, position floutée côté serveur
-- (~500 m, ~2 km dans les pays à risque ; la position exacte n'est jamais stockée),
-- filtre de mots (crus, insultes, liens, téléphones, emails), Signaler (profil requis),
-- masquage automatique à 3 signalements, profil requis pour poser.
-- Inclut aussi : alerte « nouveau message » neutre (sans pseudo ni contenu, traduite par le service worker)
-- et durée de vie push portée à 24 h pour les messages privés.

create table if not exists hdar.petit_mots (
  user_id text primary key references hdar.profiles (user_id) on delete cascade,
  body text not null check (char_length(body) between 3 and 80),
  lat double precision not null,          -- déjà floutée
  lng double precision not null,          -- déjà floutée
  radius_m int not null default 500 check (radius_m in (500, 2000)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null,        -- created_at + 30 jours, jamais repoussée
  enabled boolean not null default true,
  hidden boolean not null default false,  -- masqué par la modération (3 signalements ou admin)
  hidden_at timestamptz
);
create index if not exists petit_mots_geo on hdar.petit_mots (lat, lng) where enabled and not hidden;
alter table hdar.petit_mots enable row level security;

create table if not exists hdar.petit_mot_reports (
  owner_id text not null references hdar.petit_mots (user_id) on delete cascade,
  reporter_id text not null,
  reason text not null default '',
  body text not null default '',          -- texte signalé, pour la modération
  created_at timestamptz not null default now(),
  primary key (owner_id, reporter_id)
);
alter table hdar.petit_mot_reports enable row level security;
revoke all on hdar.petit_mots, hdar.petit_mot_reports from anon, authenticated;

-- Pays où les relations entre personnes de même sexe sont pénalisées (même liste que src/lib/hdar/safe-countries.ts).
create or replace function hdar.petit_mot_risk(p_cc text) returns boolean
language sql immutable set search_path = '' as $$
  select upper(coalesce(p_cc, '')) = any (array['DZ','MA','TN','SN','CM'])
$$;

-- Filtre : mots crus, insultes, liens, emails, numéros de téléphone (même liste que src/lib/hdar/petit-mot-filter.ts).
create or replace function hdar.petit_mot_ok(p_body text) returns boolean
language sql immutable set search_path = '' as $$
  with x as (select lower(translate(coalesce(p_body, ''),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ',
    'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY')) t)
  select not (
    t ~ '(https?://|www\.|\.(com|fr|net|org|io|me|ly)\M|@[a-z0-9-]+\.|t\.me/|snap|onlyfans|telegram|whatsapp)'
    or regexp_replace(t, '[^0-9]', '', 'g') ~ '[0-9]{8,}'
    or t ~ ('\m(bite|bites|chatte|pute|putes|salope|salopes|encul\w*|baise\w*|suce\w*|sucer|niqu\w*|branl\w*|sodom\w*|cul|couilles?|pd|pede|pedes|tapette|connard|connasse|negre|bougnoul\w*|bicot|youpin|'
      || 'fuck\w*|cock|dick|pussy|cum|blowjob|slut|whore|faggot|nigg\w*|cunt|'
      || 'puta|putas|polla|cono|mamada|follar|maricon|'
      || 'schwanz|fotze|ficken|nutte|schwuchtel|'
      || 'cazzo|figa|scopare|troia|pompino|frocio|'
      || 'caralho|buceta|foder|viado|'
      || 'escort|tarif|tarifs|nudes?)\M')
  ) from x
$$;

-- Floutage : point tiré au hasard dans un carré de ~2 × rayon autour de la position, une seule fois à la pose.
create or replace function hdar.petit_mot_blur(p_lat double precision, p_lng double precision, p_radius int)
returns table(lat double precision, lng double precision)
language sql volatile set search_path = '' as $$
  select p_lat + (random() * 2 - 1) * p_radius / 111320.0,
         p_lng + (random() * 2 - 1) * p_radius / (111320.0 * greatest(0.2, cos(radians(p_lat))))
$$;
revoke execute on function hdar.petit_mot_risk(text), hdar.petit_mot_ok(text),
  hdar.petit_mot_blur(double precision, double precision, int) from public, anon, authenticated;

create or replace function hdar.petit_mot_json(m hdar.petit_mots) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('body', m.body, 'enabled', m.enabled, 'hidden', m.hidden,
    'created_at', m.created_at, 'expires_at', m.expires_at, 'radius', m.radius_m, 'lat', m.lat, 'lng', m.lng)
$$;
revoke execute on function hdar.petit_mot_json(hdar.petit_mots) from public, anon, authenticated;

-- Mon petit mot (null s'il n'y en a pas ou s'il est expiré).
create or replace function public.hdar_petit_mot_mine() returns jsonb
language sql stable security definer set search_path = '' as $$
  select hdar.petit_mot_json(m) from hdar.petit_mots m where m.user_id = hdar.self_id() and m.expires_at > now()
$$;

-- Poser ou modifier. Modifier ne change que le texte : la date de départ, la fin et la position restent.
create or replace function public.hdar_petit_mot_save(p_body text, p_lat double precision, p_lng double precision,
  p_cc text default null, p_risk boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare s text := hdar.self_id(); b text := regexp_replace(trim(coalesce(p_body, '')), '\s+', ' ', 'g');
  cur hdar.petit_mots; r int; bl record;
begin
  if s is null then raise exception 'Crée ton profil pour poser un petit mot'; end if;
  if exists (select 1 from hdar.bans x where x.user_id = s and x.active) then raise exception 'Action impossible'; end if;
  perform hdar.require_profile(s);
  perform hdar.rate_check(s, 'petitmot', 20, interval '1 hour');
  if char_length(b) < 3 then raise exception 'Écris au moins quelques mots'; end if;
  if char_length(b) > 80 then raise exception '80 caractères au maximum'; end if;
  if not hdar.petit_mot_ok(b) then raise exception 'Ce petit mot contient des mots refusés'; end if;
  select * into cur from hdar.petit_mots where user_id = s;
  if found and cur.expires_at > now() then
    update hdar.petit_mots set body = b, updated_at = now() where user_id = s returning * into cur;
    return hdar.petit_mot_json(cur);
  end if;
  if p_lat is null or p_lng is null or p_lat not between -85 and 85 or p_lng not between -180 and 180 then
    raise exception 'Position invalide';
  end if;
  -- Nouveau petit mot : 3 au plus par 24 h (on ne contourne pas les 30 jours en retirant puis reposant en boucle).
  perform hdar.rate_check(s, 'petitmot_new', 3, interval '24 hours');
  r := case when coalesce(p_risk, false) or hdar.petit_mot_risk(p_cc) then 2000 else 500 end;
  select * into bl from hdar.petit_mot_blur(p_lat, p_lng, r);
  delete from hdar.petit_mots where user_id = s;
  insert into hdar.petit_mots (user_id, body, lat, lng, radius_m, expires_at)
    values (s, b, bl.lat, bl.lng, r, now() + interval '30 days') returning * into cur;
  return hdar.petit_mot_json(cur);
end $$;

create or replace function public.hdar_petit_mot_enable(p_on boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare s text := hdar.self_id(); cur hdar.petit_mots;
begin
  update hdar.petit_mots set enabled = coalesce(p_on, false), updated_at = now()
    where user_id = s and expires_at > now() returning * into cur;
  if not found then return null; end if;
  return hdar.petit_mot_json(cur);
end $$;

create or replace function public.hdar_petit_mot_remove() returns void
language sql volatile security definer set search_path = '' as $$
  delete from hdar.petit_mots where user_id = hdar.self_id()
$$;

-- Petits mots d'une fenêtre de carte (pas de pays entier). Rien d'exact : position déjà floutée ; « posté il y a » = minutes depuis la pose.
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

-- Signaler (profil requis). 3 signalements de personnes différentes : masqué automatiquement.
create or replace function public.hdar_petit_mot_report(p_owner text, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare s text := hdar.self_id(); o text := lower(left(coalesce(p_owner, ''), 80)); n int;
begin
  perform hdar.require_profile(s);
  perform hdar.rate_check(s, 'petitmotrep', 20, interval '24 hours');
  if o = '' or o = s then return; end if;
  insert into hdar.petit_mot_reports (owner_id, reporter_id, reason, body)
    select m.user_id, s, left(coalesce(p_reason, ''), 200), m.body from hdar.petit_mots m where m.user_id = o
    on conflict (owner_id, reporter_id) do nothing;
  select count(*) into n from hdar.petit_mot_reports where owner_id = o;
  if n >= 3 then update hdar.petit_mots set hidden = true, hidden_at = coalesce(hidden_at, now()) where user_id = o; end if;
end $$;

-- Modération admin : liste des petits mots signalés ou masqués, et rétablir / masquer.
create or replace function public.hdar_admin_petit_mots(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform hdar.admin_check(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'pseudo', p.pseudo, 'body', m.body,
      'hidden', m.hidden, 'reports', (select count(*) from hdar.petit_mot_reports r where r.owner_id = m.user_id),
      'reasons', (select jsonb_agg(r.reason) from hdar.petit_mot_reports r where r.owner_id = m.user_id),
      'created_at', m.created_at, 'expires_at', m.expires_at) order by m.hidden desc, m.created_at desc)
    from hdar.petit_mots m left join hdar.profiles p on p.user_id = m.user_id
    where m.hidden or exists (select 1 from hdar.petit_mot_reports r where r.owner_id = m.user_id)), '[]'::jsonb);
end $$;

create or replace function public.hdar_admin_petit_mot_set(p_key text, p_user text, p_hidden boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform hdar.admin_check(p_key);
  update hdar.petit_mots set hidden = coalesce(p_hidden, true), hidden_at = case when p_hidden then now() end where user_id = p_user;
  if not coalesce(p_hidden, true) then delete from hdar.petit_mot_reports where owner_id = p_user; end if;
end $$;

revoke execute on function public.hdar_petit_mot_mine(), public.hdar_petit_mot_save(text, double precision, double precision, text, boolean),
  public.hdar_petit_mot_enable(boolean), public.hdar_petit_mot_remove(),
  public.hdar_petit_mots_area(double precision, double precision, double precision, double precision),
  public.hdar_petit_mot_report(text, text), public.hdar_admin_petit_mots(text), public.hdar_admin_petit_mot_set(text, text, boolean)
  from public, anon;
grant execute on function public.hdar_petit_mot_mine(), public.hdar_petit_mot_save(text, double precision, double precision, text, boolean),
  public.hdar_petit_mot_enable(boolean), public.hdar_petit_mot_remove(),
  public.hdar_petit_mots_area(double precision, double precision, double precision, double precision),
  public.hdar_petit_mot_report(text, text), public.hdar_admin_petit_mots(text), public.hdar_admin_petit_mot_set(text, text, boolean)
  to authenticated;

-- Fin des petits mots expirés (30 jours au maximum).
select cron.unschedule(jobid) from cron.job where jobname = 'hdar-petit-mot-purge';
select cron.schedule('hdar-petit-mot-purge', '13 * * * *', $$delete from hdar.petit_mots where expires_at < now()$$);

-- ---------- Alertes « nouveau message » ----------
-- Neutre : ni pseudo ni contenu. Le service worker affiche le texte dans la langue du téléphone ;
-- le titre/corps ci-dessous ne servent que de repli (ancien service worker).
create or replace function hdar.push_message_trg() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare a text := split_part(new.thread_id, ':', 1); b text := split_part(new.thread_id, ':', 2); t text;
begin
  t := case when a = new.from_id then b else a end;
  if t is null or t = '' or hdar.is_blocked(t, new.from_id) then return new; end if;
  perform hdar.push_to(t, 'msg', new.from_id, interval '3 minutes', jsonb_build_object(
    'type', 'message', 'title', 'Nouveau message', 'body', 'Quelqu''un t''a écrit. Touche pour lire.',
    'tag', 'msg-' || new.from_id, 'url', '/?chat=' || new.from_id, 'ttl', 86400));
  return new;
end $function$;

-- push_to : identique à la version en prod, + durée de vie (ttl) transmise au relais hdar-push (1 h par défaut, 24 h au plus).
create or replace function hdar.push_to(p_user text, p_kind text, p_ref text, p_window interval, p_payload jsonb)
returns void language plpgsql security definer set search_path to '' as $function$
declare subs jsonb; vk text; sec text; meet boolean := p_kind in ('meet', 'meetflash');
  ttl int := least(86400, greatest(60, coalesce((p_payload ->> 'ttl')::int, 3600)));
begin
  if p_kind not in ('msg', 'call', 'reply', 'meet', 'meetflash', 'near') then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]'::jsonb)
    into subs from hdar.push_subs where user_id = p_user;
  if jsonb_array_length(subs) = 0 then return; end if;
  if exists (select 1 from hdar.push_sent where user_id = p_user and kind = p_kind and ref = p_ref
             and sent_at > now() - case when meet then p_window else greatest(p_window, interval '3 minutes') end) then return; end if;
  if not meet and ((select count(*) from hdar.push_log where user_id = p_user and sent_at > now() - interval '24 hours') >= 20
     or (select count(*) from hdar.push_log where user_id = p_user and sent_at > now() - interval '1 hour') >= 6) then return; end if;
  insert into hdar.push_sent (user_id, kind, ref) values (p_user, p_kind, p_ref)
    on conflict (user_id, kind, ref) do update set sent_at = now();
  insert into hdar.push_log (user_id, kind) values (p_user, p_kind);
  delete from hdar.push_log where sent_at < now() - interval '7 days';
  select decrypted_secret into vk from vault.decrypted_secrets where name = 'hdar_vapid_private';
  select decrypted_secret into sec from vault.decrypted_secrets where name = 'hdar_push_relay';
  if vk is null or sec is null then return; end if;
  perform net.http_post(
    url := 'https://hoomzhgqzwuystwburfa.supabase.co/functions/v1/hdar-push',
    body := jsonb_build_object('secret', sec, 'vapid_private', vk, 'subs', subs, 'payload', p_payload - 'ttl', 'ttl', ttl),
    headers := '{"content-type": "application/json"}'::jsonb,
    timeout_milliseconds := 5000);
exception when others then return;
end $function$;
revoke execute on function hdar.push_to(text, text, text, interval, jsonb), hdar.push_message_trg() from public, anon, authenticated;
