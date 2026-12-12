/**
 * « Petit mot » : une phrase par personne, posée sur la carte, qui reste visible même hors ligne
 * et mène au profil. 30 jours au maximum, position floutée côté serveur, Signaler, retrait d'un geste.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Bell, BellRing, Clock, Flag, MapPinned, MessageCircle, Pencil, ShieldCheck, Trash2, User, X } from "lucide-react";
import { askConfirm } from "@/lib/hdar/confirm";
import { locale, t, tf, useLang } from "@/lib/hdar/i18n";
import { usePhoto } from "@/lib/hdar/photos";
import { dismissPushAsk, enablePush, pushActive, pushSupported } from "@/lib/hdar/push";
import { useHdar } from "@/lib/hdar/store";
import { pgTime } from "@/lib/hdar/live";
import { TipBubble, useTipAllowed } from "./tip-bubble";
import { clampPetitMotAt, clusterPetitMots, daysLeft, petitMotCell, petitMotClean, petitMotOk, petitMotSnapBox, petitMotWithin, postedLabel, PETIT_MOT_MAX, type Geo, type PetitMotPoint } from "@/lib/hdar/petit-mot-filter";
import {
  cancelPlacing, closePetitMotSheet, confirmPlacing, loadMine, openPose, petitMotEnable, petitMotRemove,
  petitMotReport, petitMotSave, petitMotsArea, petitMotsClusters, setPetitMotDraft, setPetitMotDraftBody, startPlacing,
  usePetitMot, type PetitMot, type PetitMotGroup,
} from "@/lib/hdar/petit-mot";
import { flyTo } from "@/lib/hdar/map-focus";

type Box = { s: number; w: number; n: number; e: number };
type Project = (lat: number, lng: number) => { x: number; y: number };
const coral = "bg-gradient-to-r from-[#FA6F6C] to-[#ff8f6b] font-display font-extrabold text-night shadow-[0_0_24px_rgba(250,111,108,.5)]";
const useI18n = () => useLang((s) => s.lang + ":" + s.ready);
const TIP_KEY = "hdar-petit-mot-tip";

/** Enveloppe au trait, dans le même esprit que le bouton cadeau (rond, dégradé, halo). Ouverte pour poser, fermée et scellée quand un mot est sur la carte. */
function EnvelopeIcon({ sealed }: { sealed?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="size-[22px] text-night" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      {sealed ? (
        <>
          <rect x="3" y="6.2" width="18" height="13.3" rx="2.2" />
          <path d="M3.6 8.1 12 13.8 20.4 8.1" />
          <circle cx="12" cy="14.3" r="2.15" fill="#FA6F6C" stroke="#3b1020" strokeWidth="1.1" />
        </>
      ) : (
        <>
          <path d="M3 9.7v8.6a2.2 2.2 0 0 0 2.2 2.2h13.6A2.2 2.2 0 0 0 21 18.3V9.7" />
          <path d="M3 9.7 12 15.2 21 9.7" />
          <path d="M3 9.7 12 3.6 21 9.7" />
        </>
      )}
    </svg>
  );
}

/** Toucher la carte ou glisser le mot : ramène dans le rayon de 10 km autour de soi (ou du pin). */
export function dropPetitMotDraft(at: Geo) {
  const s = usePetitMot.getState();
  if (s.sheet !== "pose" || !s.placing) return;
  const here = useHdar.getState().here;
  if (!here) {
    toast(t("Pour choisir l'emplacement de ton petit mot, place-toi d'abord sur la carte."));
    return;
  }
  const next = clampPetitMotAt(here, at);
  if (!petitMotWithin(here, at)) toast(t("Ton petit mot reste autour de toi, dans un rayon de 10 km."));
  setPetitMotDraft(next, true);
}

function Face({ m, size = 28 }: { m: Pick<PetitMot, "id" | "pseudo" | "online">; size?: number }) {
  const photo = usePhoto(m.id);
  return (
    <span className="relative block shrink-0" style={{ width: size, height: size }}>
      {photo ? (
        <img src={photo} alt="" draggable={false} className={"size-full rounded-full object-cover ring-1 ring-white/25 " + (m.online ? "" : "grayscale-[.5]")} />
      ) : (
        <span className="grid size-full place-items-center rounded-full font-display font-extrabold text-white" style={{ fontSize: size * 0.45, background: "radial-gradient(circle at 30% 25%, #FA6F6C, #3b2a5a 85%)" }}>
          {m.pseudo.slice(0, 1).toUpperCase()}
        </span>
      )}
      {m.online && <span className="absolute -end-0.5 -bottom-0.5 rounded-full border-2 border-night bg-[#3EE08F]" style={{ width: size * 0.36, height: size * 0.36 }} />}
    </span>
  );
}

/** « en ligne » (point vert) pour les personnes connectées, sinon « posté il y a … ». */
function Status({ m, className = "" }: { m: PetitMot; className?: string }) {
  useI18n();
  return m.online ? (
    <span className={"inline-flex items-center gap-1 font-bold text-[#3EE08F] " + className}><span className="size-1.5 rounded-full bg-[#3EE08F]" />{t("en ligne")}</span>
  ) : (
    <span className={"text-muted " + className}>{t(postedLabel(m.mins))}</span>
  );
}

/** Zoom à partir duquel on charge les mots un par un (RPC de ville) ; en dessous, des groupes par case de grille (RPC v153). */
const NEAR_ZOOM = 10;
/** Zoom à partir duquel les bulles complètes s'affichent. */
const BUBBLE_ZOOM = 12.5;

/** Calque de la carte : petits mots de la fenêtre visible (sondage 2 min, rafraîchi après une pose).
 *  Zoom ≥ 12,5 : bulles complètes. Zoom 10 – 12,5 : pastilles, regroupées quand elles se touchent. Zoom < 10 : groupes avec compteur
 *  (jusqu'à la vue pays / continent), pour que la carte ne paraisse jamais vide. Toucher un groupe zoome, toucher un mot l'ouvre. */
export function PetitMotsLayer({ project, box, zoom, w, h }: { project: Project; box: Box; zoom: number; w: number; h: number }) {
  useI18n();
  const v = usePetitMot((s) => s.v);
  const openId = usePetitMot((s) => s.open?.id);
  const [list, setList] = useState<PetitMotGroup[]>([]);
  const q = (x: number) => (Math.round(x * 20) / 20).toFixed(2);
  const far = zoom < NEAR_ZOOM;
  const cell = petitMotCell(zoom);
  const sb = petitMotSnapBox(box, cell);
  const key = far
    ? ["g", cell, sb.s, sb.w, sb.n, sb.e].join(",")
    : ["a", 0, q(box.s - 0.05), q(box.w - 0.05), q(box.n + 0.05), q(box.e + 0.05)].join(",");
  useEffect(() => {
    const [kind, c, s, ww, n, e] = key.split(",");
    const win = { s: Number(s), w: Number(ww), n: Number(n), e: Number(e) };
    let stop = false;
    const run = () => {
      const job = kind === "g"
        ? petitMotsClusters(win, Number(c))
        : petitMotsArea(win).then((r) => r.map((m): PetitMotGroup => ({ ...m, n: 1, n_online: m.online ? 1 : 0 })));
      void job.then((r) => !stop && setList(r)).catch(() => undefined);
    };
    const tm = window.setTimeout(run, 400);
    const id = window.setInterval(() => document.visibilityState === "visible" && run(), 120_000);
    return () => { stop = true; window.clearTimeout(tm); window.clearInterval(id); };
  }, [key, v]);
  const drafting = usePetitMot((s) => s.sheet === "pose");
  const placing = usePetitMot((s) => s.placing);
  const bubbles = zoom >= BUBBLE_ZOOM;
  const points: PetitMotPoint<PetitMotGroup>[] = list
    .filter((g) => !(drafting && g.mine && g.n === 1))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.online) - Number(a.online) || b.n - a.n)
    .map((g) => ({ g, p: project(g.lat, g.lng) }))
    .filter(({ p }) => p.x > -90 && p.y > -40 && p.x < w + 90 && p.y < h + 120)
    .map(({ g, p }) => ({ item: g, x: p.x, y: p.y, lat: g.lat, lng: g.lng, n: g.n, nOnline: g.n_online }));
  if (placing) return null;
  // Sous le zoom des bulles : les pastilles qui se touchent deviennent un groupe avec compteur.
  const shown = bubbles ? points : clusterPetitMots(points, 36);
  // Bulles complètes quand elles ne se chevauchent pas ; sinon une pastille.
  const placed: { x: number; y: number }[] = [];
  const marks = shown.map((pt) => {
    const m = pt.item;
    if (pt.n > 1) return { z: 1, node: <Cluster key={"g-" + m.id} m={m} x={pt.x} y={pt.y} n={pt.n} nOnline={pt.nOnline} lat={pt.lat} lng={pt.lng} zoom={zoom} /> };
    // Une bulle complète doit tenir à l'écran (sinon pastille) : jamais de texte coupé par le bord ou la barre du haut.
    // À droite, la colonne de boutons (enveloppe, cadeau, zoom) occupe ~56 px : la bulle ne passe pas dessous.
    const col = pt.y > h - 340 && pt.y < h - 40 ? 56 : 0;
    const fits = pt.x >= 84 && pt.x <= w - 84 - col && pt.y >= 96;
    const full = bubbles && fits && !placed.some((o) => Math.abs(o.x - pt.x) < 170 && Math.abs(o.y - pt.y) < 96);
    if (full) placed.push({ x: pt.x, y: pt.y });
    return { z: full ? 2 : 0, node: <Marker key={m.id} m={m} x={pt.x} y={pt.y} full={full} active={openId === m.id} /> };
  });
  // Pastilles dessous, groupes au milieu, bulles complètes dessus : une bulle n'est jamais recouverte par un voisin.
  return <>{marks.sort((a, b) => a.z - b.z).map((k) => k.node)}</>;
}

/** Groupe de petits mots (carte dézoomée) : pastille avec une petite enveloppe et le compteur ; un toucher zoome dessus. */
function Cluster({ m, x, y, n, nOnline, lat, lng, zoom }: { m: PetitMot; x: number; y: number; n: number; nOnline: number; lat: number; lng: number; zoom: number }) {
  const hot = nOnline > 0;
  const col = hot ? "#FA6F6C" : "#8a8a99";
  const big = n >= 10;
  return (
    <div className="absolute z-[13]" style={{ left: x, top: y }}>
      <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed" style={{ width: big ? 62 : 54, height: big ? 62 : 54, borderColor: col + "70", background: col + "14" }} />
      <button type="button" data-act="petit-mot-groupe" data-n={n} aria-label={`${n} · ${t("Petit mot")}`}
        onPointerDown={(e) => e.stopPropagation()} onClick={() => flyTo(lat, lng, Math.min(14, zoom + 3))}
        className={"absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-1 rounded-full border-2 bg-[#14141c]/95 px-2 font-display font-extrabold text-ink backdrop-blur " + (big ? "h-10 min-w-11 text-[15px]" : "h-9 min-w-10 text-[14px]")}
        style={{ borderColor: col, boxShadow: hot ? "0 0 18px rgba(250,111,108,.5), 0 6px 18px rgba(0,0,0,.55)" : "0 6px 18px rgba(0,0,0,.55)" }}>
        <svg viewBox="0 0 24 24" className="size-[15px] shrink-0" aria-hidden fill="none" stroke={col} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
          <path d="M3.5 7.6 12 13.4 20.5 7.6" />
        </svg>
        <span>{n}</span>
        {hot && <span className="absolute -end-1 -top-1 size-3 rounded-full border-2 border-night bg-[#3EE08F]" />}
      </button>
    </div>
  );
}

function Marker({ m, x, y, full, active }: { m: PetitMot; x: number; y: number; full: boolean; active: boolean }) {
  const hot = m.online || m.mine || active;
  const col = hot ? "#FA6F6C" : "#8a8a99";
  const open = () => (m.mine ? usePetitMot.setState({ sheet: "mine" }) : usePetitMot.setState({ open: m }));
  return (
    <div className="absolute z-[12]" style={{ left: x, top: y }}>
      <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed" style={{ width: 44, height: 44, borderColor: col + "70", background: col + "14" }} />
      {full ? (
        <button type="button" data-act="petit-mot" aria-label={`${m.pseudo} : ${m.body}`} onPointerDown={(e) => e.stopPropagation()} onClick={open}
          className="absolute bottom-1 block text-start" style={{ transform: `translateX(-50%) ${active ? "scale(1.06)" : ""}` }}>
          <span className="block w-[160px] rounded-2xl border bg-[#14141c]/92 p-2 backdrop-blur"
            style={{ borderColor: hot ? "#FA6F6Caa" : "rgba(255,255,255,.14)", boxShadow: m.online || active ? "0 0 18px rgba(250,111,108,.45), 0 8px 24px rgba(0,0,0,.55)" : "0 8px 24px rgba(0,0,0,.55)" }}>
            <span className="flex items-start gap-1.5">
              <Face m={m} />
              <span className={"min-w-0 text-[10.5px] leading-[1.25] font-semibold break-words " + (hot ? "text-ink" : "text-ink/80")}>{m.body}</span>
            </span>
            <span className="mt-1 flex items-center justify-between gap-1 text-[9px]">
              <span className="truncate font-bold text-ink/70">{m.mine ? t("Mon petit mot") : m.pseudo}</span>
              {!m.mine && <Status m={m} className="shrink-0" />}
            </span>
          </span>
          <span className="mx-auto block size-2.5 -translate-y-1.5 rotate-45 border-r border-b bg-[#14141c]" style={{ borderColor: hot ? "#FA6F6Caa" : "rgba(255,255,255,.14)" }} />
        </button>
      ) : (
        <button type="button" data-act="petit-mot" aria-label={`${m.pseudo} : ${m.body}`} onPointerDown={(e) => e.stopPropagation()} onClick={open}
          className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full p-0.5" style={{ background: hot ? "#FA6F6C" : "#4a4a58" }}>
          <Face m={m} size={24} />
        </button>
      )}
    </div>
  );
}

function Sheet({ children, onClose, label, allowMap }: { children: ReactNode; onClose: () => void; label: string; allowMap?: boolean }) {
  return createPortal(
    <div
      className={"fixed inset-0 z-[70] flex items-end " + (allowMap ? "pointer-events-none" : "bg-black/40")}
      onClick={allowMap ? undefined : onClose}
    >
      <div role="dialog" aria-label={label} data-sheet-root onClick={(e) => e.stopPropagation()}
        className={"pointer-events-auto mx-auto max-h-[88%] w-full max-w-md overflow-y-auto rounded-t-[28px] border border-b-0 border-line bg-surface/97 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-20px_60px_rgba(0,0,0,.6)] backdrop-blur " + (allowMap ? "max-h-[58%]" : "")}>
        <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-white/20" />
        {children}
      </div>
    </div>,
    document.body,
  );
}
function Head({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <p className="font-display text-xl font-extrabold">{title}</p>
      <button type="button" aria-label={t("Fermer")} className="grid size-9 place-items-center rounded-full text-muted" onClick={onClose}><X className="size-5" /></button>
    </div>
  );
}

/** Un petit mot ouvert : qui, quoi, depuis quand, et le chemin vers le profil ou « Laisser un mot ». */
function OpenSheet({ m }: { m: PetitMot }) {
  useI18n();
  const close = () => usePetitMot.setState({ open: null });
  const onboarded = useHdar((s) => s.me.onboarded);
  const report = async () => {
    if (!onboarded) return useHdar.getState().openGate();
    const ok = await askConfirm({ title: t("Signaler ce petit mot ?"), body: t("Il sera vérifié. Après 3 signalements, il est masqué automatiquement."), confirm: t("Signaler"), danger: true });
    if (!ok) return;
    await petitMotReport(m.id, "petit mot").then(() => { toast(t("Merci, c'est signalé")); close(); usePetitMot.setState({ v: Date.now() }); }).catch((e: unknown) => toast(e instanceof Error ? e.message : t("Action impossible")));
  };
  return (
    <Sheet onClose={close} label={t("Petit mot")}>
      <div className="flex items-start gap-3">
        <Face m={m} size={64} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-2xl font-extrabold">{m.pseudo}{m.age ? <span className="text-[#A1E3C3]">, {m.age}</span> : null}</p>
          <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-xs font-bold ring-1 ring-white/10">
            {m.online ? <Status m={m} /> : <><span className="text-muted">{t("Hors ligne")}</span><span className="text-muted">·</span><Status m={m} /></>}
          </span>
        </div>
        <button type="button" aria-label={t("Signaler")} onClick={() => void report()} className="grid size-9 place-items-center rounded-full bg-white/5 text-muted ring-1 ring-white/10"><Flag className="size-4" /></button>
      </div>
      <p className="mt-4 font-display text-[20px] leading-snug font-bold break-words">« {m.body} »</p>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="size-3.5 shrink-0 text-[#A1E3C3]" /><span>{t("Position floutée, jamais l'adresse exacte")}</span></p>
      {!m.online && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-line bg-night/50 px-4 py-3 text-sm">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-white/5 text-muted ring-1 ring-white/10"><Clock className="size-4" /></span>
          <p className="text-muted"><b className="block font-display text-ink">{tf("{n} n'est pas en ligne", m.pseudo)}</b><span>{t("Laisse un mot : il l'attendra jusqu'à sa prochaine visite.")}</span></p>
        </div>
      )}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button type="button" className="flex h-12 items-center justify-center gap-2 rounded-full border border-line font-bold" onClick={() => { close(); useHdar.getState().openProfile(m.id, m.pseudo); }}>
          <User className="size-5 shrink-0" /><span>{t("Son profil")}</span>
        </button>
        <button type="button" data-act="petit-mot-write" className={"flex h-12 items-center justify-center gap-2 rounded-full whitespace-nowrap " + coral} onClick={() => { close(); useHdar.getState().openLive(m.id, m.pseudo); }}>
          <MessageCircle className="size-5 shrink-0" /><span>{m.online ? t("Écrire") : t("Laisser un mot")}</span>
        </button>
      </div>
    </Sheet>
  );
}

const IDEAS = ["Un verre ce soir ?", "Nouveau dans le coin", "Partant pour une balade", "Souvent ici après le boulot"];

/** Demande d'activation des alertes, explicite : rien ne s'active sans un appui sur « Activer les alertes ». */
function AlertsAsk() {
  useI18n();
  const [state, setState] = useState<"ask" | "on" | "off" | "na">("off");
  useEffect(() => {
    if (!pushSupported()) return setState("na");
    void pushActive().then((on) => setState(on ? "on" : Notification.permission === "denied" ? "na" : "ask"));
  }, []);
  if (state === "na" || state === "off") return null;
  if (state === "on") return <p className="mt-3 flex items-center gap-2 text-xs text-[#A1E3C3]"><Bell className="size-4 shrink-0" /><span>{t("Alertes activées sur ce téléphone.")}</span></p>;
  return (
    <div data-testid="petit-mot-alerts" className="mt-3 rounded-2xl border border-[#A1E3C3]/35 bg-[#A1E3C3]/10 p-3">
      <p className="flex items-center gap-2 text-sm font-bold"><BellRing className="size-4 shrink-0 text-[#A1E3C3]" /><span>{t("Être prévenu quand on t'écrit ?")}</span></p>
      <p className="mt-0.5 text-xs text-muted">{t("Une alerte neutre, sans pseudo ni contenu, dans la langue de ton téléphone.")}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="h-9 flex-1 rounded-full bg-[#A1E3C3] text-sm font-bold text-night"
          onClick={() => void enablePush().then((ok) => { setState(ok ? "on" : "off"); toast(ok ? t("Alertes activées") : t("Alertes refusées")); }).catch(() => setState("off"))}>
          {t("Activer les alertes")}
        </button>
        <button type="button" className="h-9 flex-1 rounded-full border border-line text-sm" onClick={() => { dismissPushAsk(); setState("off"); }}>{t("Pas maintenant")}</button>
      </div>
    </div>
  );
}

/** Poser ou modifier son petit mot (10 secondes : une phrase, un bouton). L'emplacement se choisit sur la carte. */
function PoseSheet() {
  useI18n();
  const mine = usePetitMot((s) => s.mine);
  const draft = usePetitMot((s) => s.draft);
  const here = useHdar((s) => s.here);
  const [text, setText] = useState(mine?.body ?? "");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { window.setTimeout(() => ref.current?.focus(), 80); }, []);
  const close = () => closePetitMotSheet();
  const setBody = (v: string) => { setText(v); setPetitMotDraftBody(v); };
  const body = text.trim();
  const bad = body.length >= 3 && !petitMotOk(body);
  const at = draft ?? here;
  const save = () => {
    if (body.length < 3 || bad || busy) return;
    if (!at) { toast(t("Pour choisir l'emplacement de ton petit mot, place-toi d'abord sur la carte.")); return; }
    setBusy(true);
    const move = !mine || !!draft?.moved;
    void petitMotSave(body, at, { here, move })
      .then(() => { toast(mine ? t("Petit mot modifié") : t("Petit mot posé sur la carte")); close(); })
      .catch((e: unknown) => toast(e instanceof Error ? t(e.message) : t("Action impossible")))
      .finally(() => setBusy(false));
  };
  const placing = usePetitMot((s) => s.placing);
  if (placing) {
    return createPortal(
      <div className="pointer-events-none fixed inset-0 z-[70] flex items-end">
        <div role="dialog" aria-label={t("Emplacement du petit mot")} data-sheet-root data-testid="petit-mot-place"
          className="pointer-events-auto mx-auto w-full max-w-md rounded-t-[24px] border border-b-0 border-line bg-surface/97 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-16px_40px_rgba(0,0,0,.55)] backdrop-blur">
          <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-white/20" />
          <p className="font-display text-lg font-extrabold">{t("Emplacement du petit mot")}</p>
          <p className="mt-0.5 text-xs text-muted">{t("Glisse le mot, ou touche l'endroit voulu.")}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button type="button" data-act="petit-mot-place-cancel" className="flex h-11 items-center justify-center rounded-full border border-line font-bold" onClick={cancelPlacing}>{t("Annuler")}</button>
            <button type="button" data-act="petit-mot-place-ok" className={"flex h-11 items-center justify-center rounded-full " + coral} onClick={confirmPlacing}>{t("Valider")}</button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }
  return (
    <Sheet allowMap onClose={close} label={mine ? t("Modifier mon petit mot") : t("Laisser un petit mot")}>
      <Head title={mine ? t("Modifier mon petit mot") : t("Laisser un petit mot")} onClose={close} />
      <p className="mt-1 text-xs text-muted">{t("Une phrase pour qu'on vienne te parler, même quand tu n'es pas là.")}</p>
      <div className={"mt-3 rounded-2xl bg-night/60 p-3 ring-1 " + (bad ? "ring-red-400/70" : "ring-signal/60")}>
        <textarea ref={ref} data-testid="petit-mot-input" rows={2} maxLength={PETIT_MOT_MAX} value={text} placeholder={t("Ex. : un verre en terrasse ce soir ?")}
          onChange={(e) => setBody(petitMotClean(e.target.value))}
          className="w-full resize-none bg-transparent text-[15px] leading-snug outline-none placeholder:text-muted/60" />
        <p className="flex justify-between text-[10px] text-muted">
          <span className="text-red-300">{bad ? t("Ce petit mot contient des mots refusés") : ""}</span>
          <span>{text.length} / {PETIT_MOT_MAX}</span>
        </p>
      </div>
      {!mine && (
        <div className="mt-2 flex gap-2 overflow-x-auto text-xs [scrollbar-width:none]">
          {IDEAS.map((s) => <button type="button" key={s} className="shrink-0 rounded-full bg-white/5 px-3 py-1.5 text-muted ring-1 ring-white/10" onClick={() => setBody(t(s))}>{t(s)}</button>)}
        </div>
      )}
      <button type="button" data-act="petit-mot-place" className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full border border-line font-bold" onClick={startPlacing}>
        <MapPinned className="size-4 shrink-0" />{t("Choisir l'emplacement")}
      </button>
      <div className="mt-2.5 space-y-1.5 text-xs text-muted">
        <p className="flex items-start gap-2"><MapPinned className="mt-0.5 size-4 shrink-0 text-[#A1E3C3]" /><span>{t("Glisse le mot, ou touche l'endroit voulu.")} {t("L'emplacement est flouté, jamais ton adresse. Autour de toi, dans un rayon de 10 km.")}</span></p>
        <p className="flex items-center gap-2"><Clock className="size-4 shrink-0" /><span>{t("Reste 30 jours au maximum, puis disparaît. Tu peux le retirer avant.")}</span></p>
      </div>
      <AlertsAsk />
      <button type="button" data-act="petit-mot-save" disabled={body.length < 3 || bad || busy} className={"mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full text-lg disabled:opacity-50 " + coral} onClick={save}>
        {mine ? t("Enregistrer") : t("Poser mon petit mot")}
      </button>
      <p className="mt-2 text-center text-[10px] text-muted">{t("Un seul petit mot par personne. Les mots crus sont refusés.")}</p>
    </Sheet>
  );
}

/** « Mon petit mot » : interrupteur, texte, depuis quand, jusqu'à quand, Modifier, Retirer. */
function MineSheet() {
  useI18n();
  const mine = usePetitMot((s) => s.mine);
  const [busy, setBusy] = useState(false);
  const close = () => closePetitMotSheet();
  if (!mine) return null;
  const end = pgTime(mine.expires_at);
  const mins = (Date.now() - pgTime(mine.created_at)) / 60_000;
  const left = daysLeft(end, Date.now());
  const date = new Date(end).toLocaleDateString(locale(), { day: "numeric", month: "long" });
  const toggle = () => {
    if (busy) return;
    setBusy(true);
    void petitMotEnable(!mine.enabled).catch((e: unknown) => toast(e instanceof Error ? e.message : t("Action impossible"))).finally(() => setBusy(false));
  };
  const remove = async () => {
    const ok = await askConfirm({ title: t("Retirer ton petit mot ?"), body: t("Il disparaît tout de suite de la carte."), confirm: t("Retirer"), danger: true });
    if (!ok) return;
    await petitMotRemove().then(() => { toast(t("Petit mot retiré")); close(); }).catch((e: unknown) => toast(e instanceof Error ? e.message : t("Action impossible")));
  };
  return (
    <Sheet onClose={close} label={t("Mon petit mot")}>
      <Head title={t("Mon petit mot")} onClose={close} />
      <button type="button" role="switch" aria-checked={mine.enabled} data-act="petit-mot-switch" onClick={toggle}
        className={"mt-3 flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-start ring-1 " + (mine.enabled ? "bg-[#3EE08F]/10 ring-[#3EE08F]/35" : "bg-white/5 ring-white/10")}>
        <span>
          <span className="block text-sm font-bold">{t("Affiché sur la carte")}</span>
          <span className="block text-[11px] text-muted">{mine.enabled ? t("Coupe pour le cacher tout de suite") : t("Caché : personne ne le voit")}</span>
        </span>
        <span className={"flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition " + (mine.enabled ? "justify-end bg-[#3EE08F]" : "justify-start bg-white/20")}><span className="size-6 rounded-full bg-white shadow" /></span>
      </button>
      {mine.hidden && <p className="mt-3 rounded-2xl bg-red-400/10 px-4 py-2 text-xs text-red-200 ring-1 ring-red-400/30">{t("Masqué après des signalements. L'équipe va le vérifier.")}</p>}
      <p className="mt-3 font-display text-lg leading-snug font-bold break-words">« {mine.body} »</p>
      <p className="mt-1 text-xs text-muted">{t(postedLabel(mins))}</p>
      <div className="mt-3 space-y-2 text-xs text-muted">
        <p className="flex items-center gap-2"><ShieldCheck className="size-4 shrink-0 text-[#A1E3C3]" /><span>{mine.radius === 2000 ? t("Position floutée à ~2 km. Jamais ton adresse.") : t("Position floutée à ~500 m. Jamais ton adresse.")}</span></p>
        <p className="flex items-center gap-2"><Clock className="size-4 shrink-0" /><span>{left <= 1 ? t("Disparaît demain (30 jours au maximum).") : tf("Disparaît dans {n} jours, le {n} (30 jours au maximum).", left, date)}</span></p>
      </div>
      <AlertsAsk />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button type="button" data-act="petit-mot-edit" className="flex h-12 items-center justify-center gap-2 rounded-full border border-line font-bold" onClick={() => openPose(useHdar.getState().here)}><Pencil className="size-4 shrink-0" /><span>{t("Modifier")}</span></button>
        <button type="button" data-act="petit-mot-remove" className="flex h-12 items-center justify-center gap-2 rounded-full border border-red-400/50 font-bold text-red-300" onClick={() => void remove()}><Trash2 className="size-4 shrink-0" /><span>{t("Retirer")}</span></button>
      </div>
    </Sheet>
  );
}

/** Bouton rond enveloppe, dans la colonne de droite (même taille et même halo que le cadeau). */
export function PetitMotButton() {
  useI18n();
  const onboarded = useHdar((s) => s.me.onboarded);
  const mine = usePetitMot((s) => s.mine);
  const loaded = usePetitMot((s) => s.loaded);
  const sheet = usePetitMot((s) => s.sheet);
  const [wantTip, setWantTip] = useState(() => {
    try { return !localStorage.getItem(TIP_KEY); } catch { return false; }
  });
  useEffect(() => { if (onboarded) void loadMine(); }, [onboarded]);
  const tipOn = wantTip && !mine && !sheet && loaded;
  const tipOk = useTipAllowed("petit-mot-tip", tipOn, '[data-act="petit-mot-cta"]', "right");
  const closeTip = () => { setWantTip(false); try { localStorage.setItem(TIP_KEY, "1"); } catch { /* */ } };
  const tap = () => {
    closeTip();
    if (!onboarded) return useHdar.getState().openGate();
    if (mine) usePetitMot.setState({ sheet: "mine", open: null });
    else openPose(useHdar.getState().here);
  };
  if (onboarded && !loaded) return null;
  const sealed = !!mine;
  const label = mine ? t("Mon petit mot") : t("Laisser un petit mot");
  return (
    <div className="relative">
      {tipOn && tipOk && (
        <div className="absolute end-full top-1/2 z-30 me-2 -translate-y-1/2">
          <TipBubble arrow="right" onClose={closeTip} onClick={closeTip} testId="petit-mot-tip">{t("Laisser un petit mot")}</TipBubble>
        </div>
      )}
      <button type="button" data-act="petit-mot-cta" data-tip="petit-mot" aria-label={label} onClick={tap}
        className="relative flex size-11 items-center justify-center rounded-full bg-gradient-to-br from-[#3EE08F] to-[#FA6F6C] shadow-[0_0_16px_#3EE08F]">
        <EnvelopeIcon sealed={sealed} />
        {mine?.enabled && <span className="absolute -top-0.5 -end-0.5 size-2.5 rounded-full border-2 border-night bg-[#3EE08F]" />}
      </button>
    </div>
  );
}

/** Feuilles (pose, mon mot, un mot ouvert) et ouverture automatique juste après la création du profil. */
export function PetitMotSheets() {
  const onboarded = useHdar((s) => s.me.onboarded);
  const { sheet, open } = usePetitMot();
  const was = useRef(onboarded);
  useEffect(() => { if (onboarded) void loadMine(); }, [onboarded]);
  useEffect(() => {
    if (!was.current && onboarded) {
      try {
        if (!localStorage.getItem("hdar-petit-mot-asked")) {
          localStorage.setItem("hdar-petit-mot-asked", "1");
          window.setTimeout(() => !usePetitMot.getState().mine && openPose(useHdar.getState().here), 900);
        }
      } catch { /* stockage indisponible */ }
    }
    was.current = onboarded;
  }, [onboarded]);
  return (
    <>
      {open && <OpenSheet m={open} />}
      {sheet === "pose" && <PoseSheet />}
      {sheet === "mine" && <MineSheet />}
    </>
  );
}

/** Brouillon d'emplacement : aperçu pendant la feuille, interactif en mode « Placer ». */
export function PetitMotDraft({ project, zoom: _zoom }: { project: Project; zoom: number }) {
  useI18n();
  const placing = usePetitMot((s) => s.placing);
  const draft = usePetitMot((s) => s.sheet === "pose" ? s.draft : null);
  const here = useHdar((s) => s.here);
  const me = useHdar((s) => s.me);
  if (!draft) return null;
  const p = project(draft.lat, draft.lng);
  const fake: PetitMot = { id: "me", pseudo: me.pseudo || t("Moi"), age: me.age, body: draft.body || t("Ton petit mot"), lat: draft.lat, lng: draft.lng, online: true, mins: 0, mine: true };
  const onDown = (e: ReactPointerEvent) => {
    if (!placing) return;
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, lat: draft.lat, lng: draft.lng };
    const move = (ev: PointerEvent) => {
      const origin = project(start.lat, start.lng);
      const hit = unproject(project, start, origin, ev.clientX - start.x, ev.clientY - start.y);
      const h = useHdar.getState().here;
      setPetitMotDraft(h ? clampPetitMotAt(h, hit) : hit, true);
    };
    const up = () => {
      el.releasePointerCapture(e.pointerId);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const originAt = here ?? draft;
  const circle = placing && originAt ? radiusPx(project, originAt) : 0;
  const origin = originAt ? project(originAt.lat, originAt.lng) : null;
  return (
    <>
      {origin && circle > 8 && (
        <span aria-hidden data-act="petit-mot-radius" className="pointer-events-none absolute z-[16] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-signal/60 bg-signal/[.08]"
          style={{ left: origin.x, top: origin.y, width: circle * 2, height: circle * 2 }} />
      )}
      <div className="absolute z-[20]" style={{ left: p.x, top: p.y }} data-act="petit-mot-draft">
        <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-signal/80 bg-signal/15" style={{ width: placing ? 64 : 52, height: placing ? 64 : 52 }} />
        <div
          role={placing ? "button" : undefined}
          aria-label={t("Emplacement du petit mot")}
          onPointerDown={onDown}
          className={"absolute bottom-1 block text-start " + (placing ? "cursor-grab active:cursor-grabbing" : "pointer-events-none")}
          style={{ transform: "translateX(-50%)" }}
        >
          <div className={"rounded-2xl border border-signal bg-[#14141c]/95 p-2.5 shadow-[0_0_18px_rgba(250,111,108,.45),0_8px_24px_rgba(0,0,0,.55)] backdrop-blur " + (placing ? "w-[180px]" : "w-[150px]")}>
            <div className="flex items-start gap-1.5">
              <Face m={fake} />
              <p className="min-w-0 text-[11px] leading-[1.3] font-semibold break-words text-ink">{draft.body || t("Ton petit mot")}</p>
            </div>
          </div>
          <span className="mx-auto block size-2.5 -translate-y-1.5 rotate-45 border-r border-b border-signal bg-[#14141c]" />
        </div>
        <MapPinned className="pointer-events-none absolute left-1/2 top-0 size-6 -translate-x-1/2 -translate-y-[2px] text-signal drop-shadow-[0_2px_6px_rgba(0,0,0,.8)]" strokeWidth={2.4} />
        <p className="pointer-events-none absolute top-6 left-1/2 w-max -translate-x-1/2 rounded-full bg-night/90 px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap text-signal ring-1 ring-signal/40">{t("Emplacement du petit mot")}</p>
      </div>
    </>
  );
}

/** Rayon en pixels d'un cercle de 10 km, calé sur la projection de la carte. */
function radiusPx(project: Project, at: Geo) {
  const north = { lat: at.lat + 10_000 / 110_540, lng: at.lng };
  const a = project(at.lat, at.lng);
  const b = project(north.lat, north.lng);
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Inverse locale de project : un décalage en pixels depuis un point connu. */
function unproject(project: Project, start: Geo, origin: { x: number; y: number }, dx: number, dy: number): Geo {
  // 1° lat ≈ 111 320 m ; on estime l'échelle en projetant un petit pas.
  const step = 0.001;
  const n = project(start.lat + step, start.lng);
  const e = project(start.lat, start.lng + step);
  const dlat = n.y !== origin.y ? step * (-dy) / (n.y - origin.y) : 0; // y down → north is negative dy when n.y < origin.y
  const dlng = e.x !== origin.x ? step * dx / (e.x - origin.x) : 0;
  return { lat: start.lat + dlat, lng: start.lng + dlng };
}
