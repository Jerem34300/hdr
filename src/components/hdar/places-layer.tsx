import { pubGet } from "@/lib/hdar/pub";
import { VideoSection } from "./video-section";
import { startPoll } from "@/lib/hdar/poll";
import { useOpenAtTop } from "@/lib/hdar/scroll-end";
import { scrollListEnd } from "@/lib/hdar/scroll-end";
import { locale, t, tf, useLang } from "@/lib/hdar/i18n";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { PlaceLinkButtons, placeLinks } from "./place-links";
import { getPlace, placeClick, placeComment, placeCommentDelete, placeCommentReport, placeInfo, placeRate, placeSeen, type PlaceInfo, listPlaces, listToilets, listOutings, placeHide, placeMessages, placeSend, placeSendMedia, placeWriteKm, distLabel, proposePlace, type PlaceDetail, type PlaceKind, type PlaceLine, type PlacePin, type PlaceVenue } from "@/lib/hdar/live";
import { discoverDemoActive, discoverDemoCard, discoverDemoPins } from "@/lib/hdar/discover";
import { hasPlaceFacts, isEstablishmentPlace, placeFactsFallbackKey } from "@/lib/hdar/place-facts";
import { usePlaceFacts } from "@/lib/hdar/place-photos";
import { isPaidPartner } from "@/lib/hdar/discover-utils";
import { venueOf } from "@/lib/hdar/venue";
import { DiscoverClaimFromStore, DiscoverFiche, toDiscoverCard } from "./discover-sheet";
import { locatedInRiskCountry } from "@/lib/hdar/safe-countries";
import { useCountry } from "@/lib/hdar/country";
import { setOpenPlace } from "@/lib/hdar/activity";
import { haversine } from "@/lib/hdar/rules";
import { RoomAttach, RoomMedia } from "./media-composer";
import { useHdar } from "@/lib/hdar/store";
import { useAmAdmin } from "@/lib/hdar/admin-mode";

export const PLACE_KINDS: Record<PlaceKind, { label: string; icon: string; color: string }> = {
  cruising: { label: "Lieu public", icon: "🌲", color: "#34d399" },
  beach: { label: "Plage naturiste", icon: "🏖️", color: "#38bdf8" },
  park: { label: "Parc / jardin", icon: "🌳", color: "#a3e635" },
  aire: { label: "Aire / parking", icon: "🅿️", color: "#fbbf24" },
  garden: { label: "Jardin", icon: "🌷", color: "#86efac" },
  viewpoint: { label: "Belvédère / point de vue", icon: "🔭", color: "#fcd34d" },
  square: { label: "Place", icon: "⛲", color: "#93c5fd" },
  promenade: { label: "Promenade", icon: "🚶", color: "#5eead4" },
  other: { label: "Autre lieu", icon: "📌", color: "#c4b5fd" },
  toilets: { label: "Toilettes publiques", icon: "🚻", color: "#94a3b8" },
  bar: { label: "Bar", icon: "🍸", color: "#FF6B9A" },
  club: { label: "Club", icon: "🪩", color: "#8B7CFF" },
  sauna: { label: "Sauna", icon: "♨️", color: "#F5B942" },
  association: { label: "Association", icon: "🏅", color: "#34D399" },
};
const PROPOSABLE: PlaceKind[] = ["park", "garden", "viewpoint", "square", "promenade", "beach", "aire", "cruising", "other"];
const LAYER_KEY = "hdar-places-layer";
const TOILETS_KEY = "hdar-toilets-layer";
export function toiletsLayerOn() {
  return typeof localStorage === "undefined" || localStorage.getItem(TOILETS_KEY) !== "off";
}
export function setToiletsLayer(on: boolean) {
  localStorage.setItem(TOILETS_KEY, on ? "on" : "off");
}

/** Cache tuile toilettes (clé arrondie à 0,05°) : évite de retaper PostgREST à chaque pan. */
const toiletTiles = new Map<string, { at: number; rows: PlacePin[] }>();
const toiletLoads = new Map<string, Promise<PlacePin[]>>();
const TOILET_TTL = 5 * 60_000;
function toiletKey(s: number, w: number, n: number, e: number) {
  const r = (v: number) => (Math.round(v * 20) / 20).toFixed(2);
  return `${r(s)},${r(w)},${r(n)},${r(e)}`;
}
function loadToiletTile(s: number, w: number, n: number, e: number) {
  const k = toiletKey(s, w, n, e);
  const hit = toiletTiles.get(k);
  if (hit && Date.now() - hit.at < TOILET_TTL) return Promise.resolve(hit.rows);
  let p = toiletLoads.get(k);
  if (!p) {
    p = listToilets(s, w, n, e)
      .then((r) => {
        const rows = r.map((x) => ({ ...x, kind: "toilets" as const, name: "Toilettes publiques", partner: false }));
        toiletTiles.set(k, { at: Date.now(), rows });
        if (toiletTiles.size > 40) {
          const oldest = [...toiletTiles.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest) toiletTiles.delete(oldest[0]);
        }
        return rows;
      })
      .finally(() => toiletLoads.delete(k));
    toiletLoads.set(k, p);
  }
  return p;
}

/** Public toilets, fetched for the visible box only from zoom 12 (there are tens of thousands). */
export function useToilets(on: boolean, box: { s: number; w: number; n: number; e: number }, zoom: number): PlacePin[] {
  const [rows, setRows] = useState<PlacePin[]>([]);
  const active = on && zoom >= 12;
  const key = toiletKey(box.s, box.w, box.n, box.e);
  useEffect(() => {
    if (!active) {
      setRows([]);
      return;
    }
    const [s, w, n, e] = key.split(",").map(Number);
    let stop = false;
    // Décalage : laisse places + live_map partir avant (fan-out ouvert).
    const t = window.setTimeout(() => {
      void loadToiletTile(s - 0.02, w - 0.02, n + 0.02, e + 0.02)
        .then((r) => { if (!stop) setRows(r); })
        .catch(() => undefined);
    }, 700);
    return () => {
      stop = true;
      window.clearTimeout(t);
    };
  }, [active, key]);
  return active ? rows : [];
}

export function placesLayerOn() {
  return typeof localStorage === "undefined" || localStorage.getItem(LAYER_KEY) !== "off";
}
export function setPlacesLayer(on: boolean) {
  localStorage.setItem(LAYER_KEY, on ? "on" : "off");
}

let cache: PlacePin[] | null = null;
let cacheAt = 0;
let loading: Promise<PlacePin[]> | null = null;
const PLACES_TTL = 10 * 60_000;
// Une seule RPC monde (cache serveur v134, ~2 000 pins) ; le filtre ville se fait côté client.
// Avant : jusqu'à 12 RPC cases de 1° en parallèle → saturait le pool PostgREST (10) dès 1-2 utilisateurs.
// v141 : la même carte pour tout le monde, servie par le CDN (la base n'est lue qu'une fois par période) ;
// repli sur l'appel direct si le CDN ou la base ne répond pas.
const worldDirect = () => listPlaces(-90, -180, 90, 180);
const loadWorld = () => (loading ??= pubGet<PlacePin[] | null>("places", {}, worldDirect).then((r) => (Array.isArray(r) ? r : worldDirect())).then((r) => { cache = r; cacheAt = Date.now(); return r; }).finally(() => (loading = null)));
export type PlacesView = { s: number; w: number; n: number; e: number };
function inView(p: PlacePin, vb: PlacesView) {
  if (p.lat < vb.s || p.lat > vb.n) return false;
  if (vb.w <= vb.e) return p.lng >= vb.w && p.lng <= vb.e;
  return p.lng >= vb.w || p.lng <= vb.e;
}

/** Lieux permanents : 1 chargement monde / 10 min, filtre bbox local si zoomé (plus de fan-out tuiles). */
export function usePlaces(on: boolean, vb?: PlacesView | null, zoom = 0) {
  const [rows, setRows] = useState<PlacePin[]>(cache ?? []);
  const city = !!vb && zoom >= 8;
  const vbKey = city && vb ? [vb.s.toFixed(2), vb.w.toFixed(2), vb.n.toFixed(2), vb.e.toFixed(2)].join(",") : "world";
  const vbRef = useRef(vb);
  vbRef.current = vb;
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const apply = (all: PlacePin[]) => {
      if (stop) return;
      const box = vbRef.current;
      if (!city || !box) { setRows(all); return; }
      setRows(all.filter((p) => inView(p, box)));
    };
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (cache && Date.now() - cacheAt < PLACES_TTL) { apply(cache); return; }
      void loadWorld().then(apply).catch(() => undefined);
    };
    refresh();
    const t = window.setInterval(refresh, PLACES_TTL + Math.random() * 60_000);
    const vis = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", vis);
    return () => {
      stop = true;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [on, vbKey, city]);
  const live = on ? rows : [];
  if (!discoverDemoActive()) return live;
  const demo = discoverDemoPins();
  const ids = new Set(demo.map((p) => p.id));
  return [...demo, ...live.filter((p) => !ids.has(p.id))];
}

function PlaceBeforeYouGo({ place }: { place: { id: string; name?: string | null; city?: string | null; kind: PlaceKind; venue?: PlaceVenue | null; hours?: string | null; tags?: string[] | null } }) {
  useLang();
  const facts = usePlaceFacts(place);
  const known = hasPlaceFacts(facts);
  const establishment = isEstablishmentPlace(place);
  const aides = (
    <li>
      {t("Préservatifs, PrEP, dépistage :")}{" "}
      <a className="underline" href="https://www.aides.org" target="_blank" rel="noopener" translate="no">
        AIDES
      </a>
      .
    </li>
  );
  const factItems = (
    <>
      {facts.hours && (
        <li>
          <span className="font-semibold text-ink">{t("Horaires")} : </span>
          <span translate="no">{facts.hours}</span>
        </li>
      )}
      {facts.entry && (
        <li>
          <span className="font-semibold text-ink">{t("Entrée")} : </span>
          <span translate="no">{facts.entry}</span>
        </li>
      )}
      {facts.events.length > 0 && facts.events.map((line, i) => (
        <li key={`ev-${i}`}>
          {i === 0 ? <span className="font-semibold text-ink">{t("Soirées")} : </span> : null}
          <span translate="no">{line}</span>
        </li>
      ))}
      {facts.tags.length > 0 && (
        <li>
          <span className="font-semibold text-ink">{t("Ambiance")} : </span>
          <span translate="no">{facts.tags.join(" · ")}</span>
        </li>
      )}
    </>
  );
  return (
    <div data-testid="before-you-go" className="mt-4 rounded-2xl bg-night p-4 text-xs leading-relaxed text-muted">
      <p className="font-bold text-ink">{t("Avant d'y aller")}</p>
      {establishment ? (
        <ul className="mt-1 list-disc space-y-1 ps-4">
          {known ? factItems : <li>{t(placeFactsFallbackKey(place))}</li>}
        </ul>
      ) : (
        <ul className="mt-1 list-disc space-y-1 ps-4">
          {known && factItems}
          <li>{t("Discrétion : c'est un lieu public, respecte les autres usagers, les familles et les riverains.")}</li>
          <li>{t("La loi s'applique : l'exhibition sexuelle dans un lieu accessible au public est un délit. Le naturisme n'est autorisé que sur les zones prévues.")}</li>
          <li>{t("Consentement toujours, et uniquement entre adultes.")}</li>
          <li>{t("Préviens un proche, garde ton téléphone chargé, méfie-toi des guet-apens.")}</li>
          {aides}
        </ul>
      )}
    </div>
  );
}

function samePlaceName(a: string, b: string) {
  const n = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "'").replace(/\s+/g, " ").trim();
  return n(a) === n(b);
}

function mergePlacePhotos(base: PlaceDetail, live: PlaceDetail): PlaceDetail {
  const photos = (live.photos && live.photos.length ? live.photos : base.photos) ?? [];
  return { ...base, ...live, photos, name: base.name || live.name };
}

export function PlaceSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [p, setP] = useState<PlaceDetail | null>(null);
  const [claim, setClaim] = useState(false);
  const [edit, setEdit] = useState(false);
  const [owner, setOwner] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  useOpenAtTop(sheetRef, id);
  useEffect(() => {
    let stop = false;
    const demo = discoverDemoActive() ? discoverDemoCard(id) : null;
    if (demo) {
      setP({ ...demo, source: demo.source ?? "demo", source_ref: demo.source_ref ?? null, photos: demo.photos ?? [] } as PlaceDetail);
    }
    const applyLive = (live: PlaceDetail) => {
      if (stop) return;
      setP((prev) => (prev ? mergePlacePhotos(prev, live) : live));
    };
    void getPlace(id).then((live) => { if (live) applyLive(live); }).catch(() => undefined);
    // Fiche démo (ex. demo-impact) : récupérer les photos déjà en colonne sur le lieu réel homonyme.
    if (demo && !(demo.photos && demo.photos.length)) {
      const pad = 0.03;
      void listPlaces(demo.lat - pad, demo.lng - pad, demo.lat + pad, demo.lng + pad)
        .then(async (pins) => {
          const match = pins.find((x) => x.id !== demo.id && samePlaceName(x.name, demo.name));
          if (!match) return null;
          return getPlace(match.id);
        })
        .then((live) => { if (live) applyLive(live); })
        .catch(() => undefined);
    }
    void placeInfo(id).then((info) => { if (!stop) setOwner(!!info?.owner); }).catch(() => undefined);
    const h = useHdar.getState().here;
    void placeSeen(id, h?.lat ?? null, h?.lng ?? null).catch(() => undefined);
    setOpenPlace(id);
    setClaim(false);
    setEdit(false);
    return () => { stop = true; setOpenPlace(null); };
  }, [id]);
  useLang();
  if (p && (claim || edit)) {
    return <DiscoverClaimFromStore place={toDiscoverCard(p)} startAt={edit ? "edit" : "intro"} onClose={() => { setClaim(false); setEdit(false); }} />;
  }
  if (!p) {
    return (
      <div ref={sheetRef} data-sheet-root className="hdar-sheet-up absolute inset-x-0 bottom-0 z-40 max-h-[75%] overflow-y-auto rounded-t-3xl border border-b-0 border-line bg-surface p-5 pb-8 shadow-2xl">
        <button type="button" aria-label={t("Fermer")} className="absolute top-3 end-3 flex size-10 items-center justify-center" onClick={onClose}>
          <X className="size-5" />
        </button>
        <p className="py-8 text-center text-sm text-muted">{t("Chargement…")}</p>
      </div>
    );
  }
  const risk = locatedInRiskCountry(useCountry.getState().auto, useCountry.getState().cdn);
  const paid = isPaidPartner(p);
  const venue = p.venue ?? venueOf(p.kind);
  const isVenue = venue === "bar" || venue === "club" || venue === "sauna" || venue === "shop" || venue === "exchange" || venue === "association" || p.listing === "discover" || p.listing === "partner";
  const claimable = !paid && !p.verified && p.kind !== "toilets" && isVenue;
  return (
    <DiscoverFiche
      place={toDiscoverCard({ ...p, photos: p.photos ?? [] })}
      onClose={onClose}
      onClaim={claimable ? () => setClaim(true) : undefined}
      onEdit={owner ? () => setEdit(true) : undefined}
      risk={risk}
      reviews={p.kind !== "toilets" ? <PlaceExtras id={p.id} description={p.description} onlyReviews /> : undefined}
      chat={<PlaceChat place={p} />}
      notice={p.kind === "toilets" ? (
        <p className="mt-4 rounded-2xl bg-night p-4 text-xs leading-relaxed text-muted">
          {t("Toilettes publiques issues d'OpenStreetMap : horaires et accès peuvent varier. Respecte les lieux et les autres usagers.")}
        </p>
      ) : (
        <PlaceBeforeYouGo place={p} />
      )}
    >
      {p.source === "osm" && <p className="mt-3 text-[11px] text-muted">{t("Données © OpenStreetMap contributors (ODbL).")}</p>}
    </DiscoverFiche>
  );
}

export function ProposePlaceSheet({ at, onClose }: { at: { lat: number; lng: number }; onClose: () => void }) {
  const onboarded = useHdar((s) => s.me.onboarded);
  const openGate = useHdar((s) => s.openGate);
  const [kind, setKind] = useState<PlaceKind>("park");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const field = "w-full rounded-2xl border border-line bg-night px-4 py-3 text-ink outline-none focus:border-signal";
  return (
    <div className="hdar-sheet-up absolute inset-x-0 bottom-0 z-40 max-h-[85%] overflow-y-auto rounded-t-3xl border border-b-0 border-line bg-surface p-5 pb-8 shadow-2xl">
      <button type="button" aria-label="Fermer" className="absolute top-3 end-3 flex size-10 items-center justify-center" onClick={onClose}>
        <X className="size-5" />
      </button>
      <h2 className="font-display text-xl font-extrabold">Proposer un lieu</h2>
      <p className="mt-1 text-sm text-muted">
        Lieu gratuit et public uniquement (pas de commerce). Il sera placé au centre de la carte et vérifié avant publication.
      </p>
      {!onboarded ? (
        <button type="button" className="mt-4 h-12 w-full rounded-full bg-signal font-bold text-night" onClick={openGate}>
          Crée ton profil pour proposer un lieu
        </button>
      ) : (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            proposePlace(kind, name, desc, at.lat, at.lng)
              .then(() => {
                toast("Merci ! Ton lieu sera vérifié avant d'apparaître.");
                onClose();
              })
              .catch((err: Error) => toast(err.message))
              .finally(() => setBusy(false));
          }}
        >
          <div className="flex flex-wrap gap-2">
            {PROPOSABLE.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={"h-10 rounded-full border px-3 text-sm " + (kind === k ? "border-signal bg-signal text-night" : "border-line")}
              >
                {PLACE_KINDS[k].icon} {PLACE_KINDS[k].label}
              </button>
            ))}
          </div>
          <input className={field} placeholder="Nom (ex. Bois de …)" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <textarea className={field + " min-h-24"} placeholder="Description, accès, conseils (facultatif)" maxLength={600} value={desc} onChange={(e) => setDesc(e.target.value)} />
          <button type="submit" disabled={busy || name.trim().length < 3} className="h-12 w-full rounded-full bg-signal font-bold text-night disabled:opacity-50">
            {busy ? "Envoi…" : "Envoyer pour vérification"}
          </button>
        </form>
      )}
    </div>
  );
}

export function PlaceChat({ place }: { place: PlaceDetail }) {
  useLang();
  const here = useHdar((s) => s.here);
  const isAdmin = useAmAdmin();
  const [lines, setLines] = useState<PlaceLine[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const registered = useHdar((s) => s.me.onboarded);
  const distKm = here ? haversine(here, { lat: place.lat, lng: place.lng }) / 1000 : null;
  // Même règle que le serveur (v104), pour tout le monde : profil + position + distance selon le type de lieu.
  const maxKm = placeWriteKm(place.kind);
  // Admins : écrivent partout (pas de limite de distance), les autres selon le type de lieu.
  const canPost = isAdmin || (registered && distKm != null && distKm <= maxKm);
  useEffect(() => {
    let stop = false;
    const load = () => {
      return placeMessages(place.id)
        .then((r) => {
          if (!stop) setLines(r);
          setOpenPlace(place.id);
        });
    };
    // Sonnette Realtime (v127) + secours lent au premier plan
    const end = startPoll(load, { every: 6000, idle: 30_000, topic: `typing:place:${place.id}` });
    return () => {
      stop = true;
      end();
    };
  }, [place.id]);
  useEffect(() => {
    // scrollIntoView returns a Promise in recent Chrome: never return it from an effect.
    scrollListEnd(end.current);
  }, [lines.length]);
  const send = () => {
    const b = text.trim();
    if (!b || !canPost) return;
    setBusy(true);
    placeSend(place.id, b, here?.lat ?? null, here?.lng ?? null)
      .then(() => placeMessages(place.id))
      .then((r) => {
        setLines(r);
        setText("");
      })
      .catch((e: Error) => toast(e.message))
      .finally(() => setBusy(false));
  };
  const preview = lines.slice(-5);
  return (
    <div className="mt-2 rounded-2xl border border-line bg-night/40 p-3" data-testid="place-chat">
      <h3 className="font-display font-bold">{t("Chat du lieu")}</h3>
      <p className="mt-0.5 text-sm text-ink">{t("Discute du lieu et donne-toi rendez-vous ici.")}</p>
      <p className="text-xs text-muted">{tf("Lisible par tous · messages effacés après 24 h · écrire : à moins de {n}.", distLabel(maxKm))}</p>
      <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto rounded-2xl bg-night p-3 text-sm">
        {lines.length === 0 && <p className="py-3 text-center text-xs text-muted">{t("Aucun message pour l'instant. Écris pour discuter ou proposer un rendez-vous.")}</p>}
        {lines.length > 5 && <p className="text-[11px] text-muted">{tf("Aperçu des {n} derniers messages.", 5)}</p>}
        {preview.map((l) => (
          <p key={l.id} className={l.mine ? "text-end" : ""}>
            <span className="text-xs font-bold text-muted" translate="no">{l.mine ? t("Toi") : l.pseudo}</span>{" "}
            {l.body ? <span className="break-words" translate="no">{l.body}</span> : <span className="mt-1 block"><RoomMedia scope="place" id={l.id} mine={l.mine} /></span>}
            {(l.mine || isAdmin) && (
              <button
                type="button"
                aria-label={t("Supprimer")}
                className="ms-1 text-xs text-muted"
                onClick={() => void placeHide(l.id).then(() => setLines((x) => x.filter((y) => y.id !== l.id)))}
              >
                ×
              </button>
            )}
          </p>
        ))}
        <div ref={end} />
      </div>
      {canPost ? (
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <RoomAttach
            send={(k, path, d) =>
              placeSendMedia(place.id, k, path, d, here!.lat, here!.lng).then(() => placeMessages(place.id)).then(setLines)
            }
          />
          <input
            className="h-11 min-w-0 flex-1 rounded-full border border-line bg-night px-4 text-sm outline-none focus:border-signal"
            ref={inputRef}
            placeholder={t("Écrire ou proposer un rendez-vous…")}
            maxLength={240}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" disabled={busy || !text.trim()} className="h-11 rounded-full bg-signal px-4 text-sm font-bold text-night disabled:opacity-50">
            {t("Envoyer")}
          </button>
        </form>
      ) : (
        <p className="mt-2 rounded-2xl border border-line px-3 py-2 text-xs text-muted">
          {!registered
            ? t("Crée ton profil pour écrire dans le chat d'un lieu.")
            : distKm == null
              ? t("Active ta localisation (bouton viseur) pour écrire ici.")
              : tf("Tu es à {n} : rapproche-toi à moins de {n} pour écrire.", distLabel(distKm), distLabel(maxKm))}
        </p>
      )}
    </div>
  );
}

export function Stars({ value, onPick, size = "text-2xl" }: { value: number; onPick?: (n: number) => void; size?: string }) {
  useLang();
  return (
    <span className={"inline-flex " + size}>
      {[1, 2, 3, 4, 5].map((n) =>
        onPick ? (
          <button key={n} type="button" aria-label={n > 1 ? tf("{n} étoiles", n) : t("1 étoile")} className="px-0.5" onClick={() => onPick(n)}>
            <span className={n <= value ? "text-[#fbbf24]" : "text-line"}>★</span>
          </button>
        ) : (
          <span key={n} className={n <= Math.round(value) ? "text-[#fbbf24]" : "text-line"}>★</span>
        ),
      )}
    </span>
  );
}

/** Photos, site, contact (lieux partenaires), puis notes et commentaires selon les réglages du propriétaire. */
function PlaceExtras({ id, description = null, onlyReviews = false }: { id: string; description?: string | null; onlyReviews?: boolean }) {
  useLang();
  const onboarded = useHdar((s) => s.me.onboarded);
  const openGate = useHdar((s) => s.openGate);
  const [info, setInfo] = useState<PlaceInfo | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const demoInfo = (): PlaceInfo => ({
    website: null, contact: null, photos: [], owner: false,
    ratings_on: true, comments_on: true, comments_public: true,
    avg: null, count: 0, mine: null, comments: [],
  });
  const load = () =>
    void placeInfo(id)
      .then((r) => {
        if (r) setInfo(r);
        else if (discoverDemoActive()) setInfo(demoInfo());
      })
      .catch(() => {
        if (discoverDemoActive()) setInfo(demoInfo());
      });
  useEffect(load, [id]);
  if (!info) return null;
  const rate = (n: number) => {
    if (!onboarded) return openGate();
    placeRate(id, info.mine === n ? null : n).then(load).catch((e: Error) => toast(e.message));
  };
  const send = () => {
    setBusy(true);
    placeComment(id, text)
      .then(() => {
        setText("");
        toast(info.comments_public ? t("Commentaire publié") : t("Commentaire envoyé au lieu"));
        load();
      })
      .catch((e: Error) => toast(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <>
      {!onlyReviews && info.photos.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {info.photos.map((src, i) => (
            <img key={i} src={src.startsWith("data:image/") ? src : ""} alt="" className="h-32 shrink-0 rounded-2xl object-cover" />
          ))}
        </div>
      )}
      {!onlyReviews && <VideoSection target="place" id={id} canEdit={info.owner} title={t("Vidéos du lieu")} />}
      {!onlyReviews && <PlaceLinkButtons links={placeLinks(info.website, info.contact, description)} onOpen={(l) => l.kind === "web" && void placeClick(id).catch(() => undefined)} />}
      {info.ratings_on && (
        <div className="mt-4" data-testid="place-ratings">
          <div className="flex items-center gap-2">
            <Stars value={info.avg ?? 0} size="text-lg" />
            <span className="text-sm text-muted">{info.count ? (info.count > 1 ? tf("{n} / 5 · {n} notes", info.avg ?? 0, info.count) : tf("{n} / 5 · {n} note", info.avg ?? 0, info.count)) : t("Pas encore de note")}</span>
          </div>
          {!info.owner && (
            <p className="mt-1 flex items-center gap-2 text-xs text-muted">
              {info.mine ? t("Ta note (touche pour changer, retouche pour retirer) :") : t("Note ce lieu :")} <Stars value={info.mine ?? 0} onPick={rate} />
            </p>
          )}
        </div>
      )}
      {info.comments_on && (
        <div className="mt-4" data-testid="place-comments">
          <h3 className="font-display font-bold">{info.comments_public || info.owner ? t("Commentaires") : t("Laisser un commentaire au lieu")}</h3>
          {!info.comments_public && !info.owner && <p className="text-xs text-muted">{t("Ton commentaire sera lu uniquement par l'établissement.")}</p>}
          <ul className="mt-2 space-y-2">
            {info.comments.map((c) => (
              <li key={c.id} className="rounded-2xl bg-night p-3 text-sm">
                <p className="text-xs text-muted">
                  <b className="text-ink" translate="no">{c.mine ? t("Toi") : c.pseudo}</b> {c.stars ? `· ${"★".repeat(c.stars)}` : ""} · {new Date(c.at).toLocaleDateString(locale())}
                </p>
                <p className="mt-1 break-words" translate="no">{c.body}</p>
                {c.reply && <p className="mt-1.5 rounded-xl border-s-2 border-[#fbbf24] bg-night px-3 py-1.5 text-xs"><b className="text-[#fbbf24]">{t("Réponse du lieu :")}</b> <span translate="no">{c.reply}</span></p>}
                <div className="mt-1 text-end text-xs text-muted">
                  {c.mine ? (
                    <button type="button" className="underline" onClick={() => void placeCommentDelete(c.id).then(load)}>{t("Supprimer")}</button>
                  ) : (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        const r = window.prompt(t("Pourquoi signaler ce commentaire ?"));
                        if (r !== null) void placeCommentReport(c.id, r).then(() => toast(t("Merci, on regarde ça.")));
                      }}
                    >
                      {t("Signaler")}
                    </button>
                  )}
                </div>
              </li>
            ))}
            {info.comments.length === 0 && (info.comments_public || info.owner) && <li className="text-xs text-muted">{t("Aucun commentaire pour l'instant.")}</li>}
          </ul>
          {!info.owner &&
            (onboarded ? (
              <form
                className="mt-2 flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <input
                  className="h-11 min-w-0 flex-1 rounded-full border border-line bg-night px-4 text-sm outline-none focus:border-signal"
                  placeholder={t("Ton avis sur ce lieu…")}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <button type="submit" disabled={busy || text.trim().length < 2} className="h-11 rounded-full bg-signal px-4 text-sm font-bold text-night disabled:opacity-50">
                  {t("Publier")}
                </button>
              </form>
            ) : (
              <button type="button" className="mt-2 text-sm text-signal underline" onClick={openGate}>
                {t("Crée ton profil pour commenter")}
              </button>
            ))}
        </div>
      )}
    </>
  );
}

/** Cache tuile sorties OSM — même logique que les toilettes. */
const outingTiles = new Map<string, { at: number; rows: PlacePin[] }>();
const outingLoads = new Map<string, Promise<PlacePin[]>>();
const OUTING_TTL = 5 * 60_000;
function outingKey(s: number, w: number, n: number, e: number) {
  const r = (v: number) => (Math.round(v * 20) / 20).toFixed(2);
  return `${r(s)},${r(w)},${r(n)},${r(e)}`;
}
function loadOutingTile(s: number, w: number, n: number, e: number) {
  const k = outingKey(s, w, n, e);
  const hit = outingTiles.get(k);
  if (hit && Date.now() - hit.at < OUTING_TTL) return Promise.resolve(hit.rows);
  let p = outingLoads.get(k);
  if (!p) {
    p = listOutings(s, w, n, e)
      .then((r) => {
        const rows = r.map((x) => ({ ...x, partner: false }));
        outingTiles.set(k, { at: Date.now(), rows });
        if (outingTiles.size > 40) {
          const oldest = [...outingTiles.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest) outingTiles.delete(oldest[0]);
        }
        return rows;
      })
      .finally(() => outingLoads.delete(k));
    outingLoads.set(k, p);
  }
  return p;
}

/** Lieux de sortie OSM (parcs, jardins, belvédères, places, promenades), chargés pour la zone visible à partir du zoom 12. */
export function useOutings(on: boolean, box: { s: number; w: number; n: number; e: number }, zoom: number): PlacePin[] {
  const [rows, setRows] = useState<PlacePin[]>([]);
  const active = on && zoom >= 12;
  const key = outingKey(box.s, box.w, box.n, box.e);
  useEffect(() => {
    if (!active) { setRows([]); return; }
    const [s, w, n, e] = key.split(",").map(Number);
    let stop = false;
    const t = window.setTimeout(() => {
      void loadOutingTile(s - 0.02, w - 0.02, n + 0.02, e + 0.02)
        .then((r) => { if (!stop) setRows(r); })
        .catch(() => undefined);
    }, 1100);
    return () => { stop = true; window.clearTimeout(t); };
  }, [active, key]);
  return active ? rows : [];
}
