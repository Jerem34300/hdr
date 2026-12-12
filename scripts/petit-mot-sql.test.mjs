// Vérifie la migration v151 « Petit mot » dans une base PGlite locale (jamais la prod).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const STUBS = `
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
create schema hdar; create schema cron; create schema vault; create schema net;
create table cron.job (jobid serial primary key, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns int language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(id int) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create table net.calls (body jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (body) returning 1::bigint $$;
create table hdar.profiles (user_id text primary key, pseudo text, age int, profile_at timestamptz, visible_until timestamptz, updated_at timestamptz default now());
create table hdar.bans (user_id text, active boolean default true);
create table hdar.live_blocks (user_id text, blocked_id text);
create table hdar.rate_limits (user_id text, bucket text, window_start timestamptz, hits int default 0, primary key (user_id, bucket));
create table hdar.push_subs (endpoint text primary key, user_id text, p256dh text, auth text);
create table hdar.push_sent (user_id text, kind text, ref text, sent_at timestamptz default now(), primary key (user_id, kind, ref));
create table hdar.push_log (id bigserial primary key, user_id text, kind text, sent_at timestamptz default now());
create table hdar.live_messages (id bigserial primary key, thread_id text, from_id text, body text, kind text default 'text');
-- Comme en prod : sans session liée, self_id() lève une exception.
create function hdar.self_id() returns text language plpgsql stable as $$ declare s text := nullif(current_setting('test.uid', true), ''); begin if s is null then raise exception 'Non connecté'; end if; return s; end $$;
create function hdar.is_blocked(a text, b text) returns boolean language sql stable as $$ select exists (select 1 from hdar.live_blocks where (user_id = a and blocked_id = b) or (user_id = b and blocked_id = a)) $$;
create function hdar.admin_check(k text) returns void language plpgsql as $$ begin if k <> 'admin' then raise exception 'admin'; end if; end $$;
create function hdar.require_profile(p_user text) returns void language plpgsql stable as $$
begin if not exists (select 1 from hdar.profiles p where p.user_id = p_user and p.profile_at is not null) then raise exception 'Crée ton profil'; end if; end $$;
create function hdar.rate_check(p_user text, p_bucket text, p_max int, p_window interval) returns void language plpgsql as $$
declare h int; begin
  insert into hdar.rate_limits as r values (p_user, p_bucket, now(), 1) on conflict (user_id, bucket) do update set hits = r.hits + 1 returning hits into h;
  if h > p_max then raise exception 'Doucement'; end if; end $$;
`;

async function db() {
  const pg = new PGlite();
  await pg.exec(STUBS);
  await pg.exec(readFileSync(new URL("../supabase/hdar_v151_petit_mot.sql", import.meta.url), "utf8"));
  await pg.exec(readFileSync(new URL("../supabase/hdar_v152_petit_mot_place.sql", import.meta.url), "utf8"));
  await pg.exec(readFileSync(new URL("../supabase/hdar_v153_petit_mots_clusters.sql", import.meta.url), "utf8"));
  await pg.exec(`insert into hdar.profiles (user_id, pseudo, age, profile_at) values ('a','Nina',29,now()),('b','Sam',26,now()),('c','Lea',38,now()),('d','Max',40,now()),('x','SansProfil',30,null);`);
  return pg;
}
const as = (pg, uid) => pg.exec(`select set_config('test.uid', '${uid}', false)`);
const one = async (pg, sql, params) => (await pg.query(sql, params)).rows[0];

test("poser : profil requis, filtre de mots, 80 caractères", async () => {
  const pg = await db();
  await as(pg, "x");
  await assert.rejects(pg.query("select public.hdar_petit_mot_save('Un verre ce soir ?', 48.86, 2.35)"), /profil/);
  await as(pg, "a");
  await assert.rejects(pg.query("select public.hdar_petit_mot_save('Viens sucer ce soir', 48.86, 2.35)"), /refusés/);
  await assert.rejects(pg.query("select public.hdar_petit_mot_save('Écris-moi sur www.site.com', 48.86, 2.35)"), /refusés/);
  await assert.rejects(pg.query("select public.hdar_petit_mot_save('Appelle 06 12 34 56 78', 48.86, 2.35)"), /refusés/);
  await assert.rejects(pg.query("select public.hdar_petit_mot_save($1, 48.86, 2.35)", ["x".repeat(81)]), /80/);
  const r = await one(pg, "select public.hdar_petit_mot_save('Terrasse vers Beaubourg ce soir, qui me rejoint ?', 48.86, 2.35) j");
  assert.equal(r.j.radius, 500);
  assert.ok(Math.abs(r.j.lat - 48.86) < 0.0046 && Math.abs(r.j.lng - 2.35) < 0.007, "floutée à ~500 m");
  assert.notEqual(r.j.lat, 48.86);
});

test("30 jours au maximum : modifier garde la date de départ et la position", async () => {
  const pg = await db();
  await as(pg, "a");
  const a = (await one(pg, "select public.hdar_petit_mot_save('Premier texte du soir', 48.86, 2.35) j")).j;
  const b = (await one(pg, "select public.hdar_petit_mot_save('Texte modifié', 40.0, 3.0) j")).j;
  assert.equal(b.body, "Texte modifié");
  assert.equal(b.expires_at, a.expires_at);
  assert.equal(b.lat, a.lat);
  const d = await one(pg, "select extract(epoch from expires_at - created_at) / 86400 d from hdar.petit_mots where user_id = 'a'");
  assert.equal(Math.round(Number(d.d)), 30);
});

test("pays à risque : flou de 2 km", async () => {
  const pg = await db();
  await as(pg, "b");
  const r = (await one(pg, "select public.hdar_petit_mot_save('Nouveau dans le quartier', 33.57, -7.59, 'MA') j")).j;
  assert.equal(r.radius, 2000);
  const r2 = (await one(pg, "select public.hdar_petit_mot_save('Autre', 1, 1, 'FR', true) j")).j; // modification : rayon inchangé
  assert.equal(r2.radius, 2000);
});

test("interrupteur, retrait et carte (« posté il y a », blocages)", async () => {
  const pg = await db();
  await as(pg, "a");
  await pg.query("select public.hdar_petit_mot_save('Terrasse ce soir ?', 48.86, 2.35)");
  await as(pg, "b");
  let area = (await one(pg, "select public.hdar_petit_mots_area(48.8, 2.3, 48.9, 2.4) j")).j;
  assert.equal(area.length, 1);
  assert.equal(area[0].pseudo, "Nina");
  assert.equal(typeof area[0].mins, "number");
  assert.equal(area[0].online, false);
  assert.deepEqual((await one(pg, "select public.hdar_petit_mots_area(40, 0, 50, 10) j")).j, []); // fenêtre trop large
  await as(pg, "");
  assert.equal((await one(pg, "select public.hdar_petit_mots_area(48.8, 2.3, 48.9, 2.4) j")).j.length, 1); // visiteur non lié : carte lisible
  await as(pg, "b");
  await pg.exec("insert into hdar.live_blocks values ('a','b')");
  assert.equal((await one(pg, "select public.hdar_petit_mots_area(48.8, 2.3, 48.9, 2.4) j")).j.length, 0);
  await pg.exec("delete from hdar.live_blocks");
  await as(pg, "a");
  await pg.query("select public.hdar_petit_mot_enable(false)");
  await as(pg, "b");
  assert.equal((await one(pg, "select public.hdar_petit_mots_area(48.8, 2.3, 48.9, 2.4) j")).j.length, 0);
  await as(pg, "a");
  await pg.query("select public.hdar_petit_mot_enable(true)");
  await pg.query("select public.hdar_petit_mot_remove()");
  assert.equal((await one(pg, "select public.hdar_petit_mot_mine() j")).j, null);
});

test("3 signalements : masqué automatiquement ; l'admin peut rétablir", async () => {
  const pg = await db();
  await as(pg, "a");
  await pg.query("select public.hdar_petit_mot_save('Terrasse ce soir ?', 48.86, 2.35)");
  for (const u of ["b", "c"]) { await as(pg, u); await pg.query("select public.hdar_petit_mot_report('a', 'Arnaque ou spam')"); }
  await as(pg, "b");
  await pg.query("select public.hdar_petit_mot_report('a', 'Doublon')"); // même personne : ne compte qu'une fois
  assert.equal((await one(pg, "select hidden from hdar.petit_mots where user_id = 'a'")).hidden, false);
  await as(pg, "d");
  await pg.query("select public.hdar_petit_mot_report('a', 'Autre')");
  assert.equal((await one(pg, "select hidden from hdar.petit_mots where user_id = 'a'")).hidden, true);
  assert.equal((await one(pg, "select public.hdar_petit_mots_area(48.8, 2.3, 48.9, 2.4) j")).j.length, 0);
  await pg.query("select public.hdar_admin_petit_mot_set('admin', 'a', false)");
  assert.equal((await one(pg, "select hidden from hdar.petit_mots where user_id = 'a'")).hidden, false);
});

test("emplacement : 10 km autour de soi, déplacement sans prolonger les 30 jours", async () => {
  const pg = await db();
  await as(pg, "a");
  const a = (await one(pg, "select public.hdar_petit_mot_save('Premier texte du soir', 48.86, 2.35, null, false, 48.86, 2.35, true) j")).j;
  // Texte seul : l'emplacement et la fin restent.
  const b = (await one(pg, "select public.hdar_petit_mot_save('Texte seul', 40.0, 3.0, null, false, 48.86, 2.35, false) j")).j;
  assert.equal(b.body, "Texte seul");
  assert.equal(b.expires_at, a.expires_at);
  assert.equal(b.lat, a.lat);
  // Trop loin (~20 km au nord) : refusé.
  await assert.rejects(pg.query("select public.hdar_petit_mot_save('Trop loin', 49.05, 2.35, null, false, 48.86, 2.35, true)"), /10 km/);
  // Déplacement proche : nouvel emplacement flouté, même date de fin.
  const c = (await one(pg, "select public.hdar_petit_mot_save('Déplacé', 48.88, 2.35, null, false, 48.86, 2.35, true) j")).j;
  assert.equal(c.expires_at, a.expires_at);
  assert.ok(Math.abs(c.lat - 48.88) < 0.0046);
  assert.notEqual(c.lat, a.lat);
});

test("alerte message : neutre (ni pseudo ni contenu) et 24 h de durée de vie", async () => {
  const pg = await db();
  await pg.exec(`insert into vault.decrypted_secrets values ('hdar_vapid_private','k'),('hdar_push_relay','s');
    insert into hdar.push_subs values ('https://push.example/1','b','p','a');
    create trigger live_messages_push after insert on hdar.live_messages for each row execute function hdar.push_message_trg();
    insert into hdar.live_messages (thread_id, from_id, body) values ('a:b', 'a', 'Contenu privé très personnel');`);
  const c = (await one(pg, "select body from net.calls")).body;
  assert.equal(c.ttl, 86400);
  const p = JSON.stringify(c.payload);
  assert.ok(!p.includes("Nina") && !p.includes("Contenu"), p);
  assert.equal(c.payload.type, "message");
  assert.equal(c.payload.ttl, undefined);
});

test("dézoom (v153) : groupes avec compteur sur toute la carte, mêmes règles de visibilité", async () => {
  const pg = await db();
  // Paris (2 mots), Lyon (1), Casablanca (1, pays à risque), un mot masqué et un mot bloqué.
  for (const [u, txt, lat, lng, cc] of [["a", "Terrasse ce soir", 48.86, 2.35, "FR"], ["b", "Un verre en fin de journée", 48.87, 2.36, "FR"], ["c", "Balade sur les quais", 45.76, 4.83, "FR"], ["d", "Nouveau dans le coin", 33.57, -7.59, "MA"]]) {
    await as(pg, u);
    await pg.query("select public.hdar_petit_mot_save($1, $2, $3, $4)", [txt, lat, lng, cc]);
  }
  await pg.exec("update hdar.profiles set visible_until = now() + interval '1 hour' where user_id = 'b'");
  // Visiteur sans session liée : la carte dézoomée reste lisible.
  await pg.exec("select set_config('test.uid', '', false)");
  const whole = (await one(pg, "select public.hdar_petit_mots_clusters(-85, -180, 85, 180, 2) j")).j;
  assert.equal(whole.reduce((n, g) => n + g.n, 0), 4, "les 4 mots sont comptés sur la carte entière");
  const paris = whole.find((g) => g.n === 2);
  assert.ok(paris && paris.n_online === 1 && paris.online === true, "le représentant d'un groupe est le mot en ligne");
  assert.equal(paris.pseudo, "Sam");
  assert.ok(Math.abs(paris.lat - 48.865) < 0.02);
  const seul = whole.find((g) => g.pseudo === "Lea");
  assert.equal(seul.n, 1);
  assert.equal(seul.body, "Balade sur les quais");
  // Fenêtre France seule : Casablanca en dehors.
  const fr = (await one(pg, "select public.hdar_petit_mots_clusters(41, -5, 51.5, 10, 2) j")).j;
  assert.equal(fr.reduce((n, g) => n + g.n, 0), 3);
  // Case minuscule : on retrouve chaque mot séparément.
  const fin = (await one(pg, "select public.hdar_petit_mots_clusters(-85, -180, 85, 180, 0.0001) j")).j;
  assert.equal(fin.length, 4);
  // Masqué / bloqué disparaissent, comme sur la RPC de ville.
  await pg.exec("update hdar.petit_mots set hidden = true where user_id = 'c'");
  await pg.exec("insert into hdar.live_blocks values ('a', 'd')");
  await as(pg, "a");
  const apres = (await one(pg, "select public.hdar_petit_mots_clusters(-85, -180, 85, 180, 2) j")).j;
  assert.equal(apres.reduce((n, g) => n + g.n, 0), 2);
  assert.equal(apres.some((g) => g.mine), true);
  // Entrées absurdes : jamais d'erreur.
  assert.deepEqual((await one(pg, "select public.hdar_petit_mots_clusters(null, 0, 1, 1, 1) j")).j, []);
  assert.ok((await one(pg, "select public.hdar_petit_mots_clusters(-500, -900, 500, 900, 1e9) j")).j.length >= 1);
});
