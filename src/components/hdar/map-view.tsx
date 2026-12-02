import { MapMeetRadar } from "./meetup";
import { startPoll } from "@/lib/hdar/poll";
import { useMeetLive } from "@/lib/hdar/meetup";
import { Crosshair as MeetFit, MapPinned, X as XIcon } from "lucide-react";
import { PIN_ERRORS, pinClear, pinSet, posChosen } from "@/lib/hdar/live";
import { toast as pinToast } from "sonner";
import { toast } from "sonner";
import { VectorBase } from "./vector-base";
import { t, useLang } from "@/lib/hdar/i18n";
const areaCache = new Map<string, string>();
import { RegionTeaser, useFirstRegion } from "./launch-offer";
function MapCityTeaser() { const c = useFirstRegion(); return <RegionTeaser c={c} className="mt-2 text-xs" />; }
import { MapGiftButton } from "./growth";
import { consumeNear } from "./live-share";
import { noticeLiveFavorites, useFavorites } from "@/lib/hdar/favorites";
import { useActivity } from "@/lib/hdar/activity";
import { TransitPin, TransitSheet } from "./transit";
import { NEAR_M, NobodyNear, nobodyNearClosed } from "./nobody-near";
import { setTransitLayer, transitLayerOn, useTransit, type TransitStop } from "@/lib/hdar/transit";
import { TrainFront } from "lucide-react";
import { TipBubble } from "./tip-bubble";
import { PLACE_KINDS, PlaceSheet, ProposePlaceSheet, placesLayerOn, setPlacesLayer, setToiletsLayer, toiletsLayerOn, usePlaces, useOutings, useToilets } from "./places-layer";
import { venueColor, venueIcon, venueOf, type VenueKind } from "@/lib/hdar/venue";
import { isPaidPartner } from "@/lib/hdar/discover-utils";
import { spiderfyOffsets } from "@/lib/hdar/map-pins";
import { useEffect, useMemo, useRef, useState } from "react";
import { AD_CATEGORIES, adPins, adsLayerOn, setAdsLayer, type AdPin } from "@/lib/hdar/ads";
import { Layers, LocateFixed, Rocket } from "lucide-react";
import { layerOfPlace, useLayers, type LayerKey } from "@/lib/hdar/map-layers";
import { LayerRow, VenueLegend } from "./map-layer-row";
import { dropPetitMotDraft, PetitMotButton, PetitMotDraft, PetitMotSheets, PetitMotsLayer } from "./petit-mot";
import { usePetitMot } from "@/lib/hdar/petit-mot";
import { Link } from "@tanstack/react-router";
import { Safe } from "./safe";
import { BoostNudge } from "./boost-nudge";
import { useActiveBoost } from "./boost";
import { useMapFocus } from "@/lib/hdar/map-focus";
import { liveMap, mapRecent, pulse, goDark, visitorPing, type LivePin, type RecentPin, type VisitorBubble } from "@/lib/hdar/live";
import { detectCountry } from "@/lib/hdar/country";
import { usePremium } from "@/lib/hdar/premium";
import { FilterButton, FilterSheet, PremiumBadge } from "./premium";
import { deviceId } from "@/lib/hdar/device";
import { track } from "@/lib/hdar/track";
import { usePhoto } from "@/lib/hdar/photos";
import { bucketDistance, haversine } from "@/lib/hdar/rules";
import { useHdar } from "@/lib/hdar/store";
import { agoLabel, approxGeo, recentActivity, type Recent } from "@/lib/hdar/recent";
import type { Zone } from "@/lib/hdar/data";
import type { LivePerson, LiveSpot, Place } from "@/lib/hdar/scene";
import { useLiveCount } from "@/lib/hdar/live-count";
import { useTick } from "@/lib/hdar/tick";

type Props = {
  place: Place;
  people: LivePerson[];
  spots: LiveSpot[];
  zones: Array<Zone & { count: number }>;
  onPerson: (id: string) => void;
  onSpot: (id: string) => void;
  onArea?: (name: string) => void;
};

type View = { lat: number; lng: number; zoom: number };

const TILE = 256;

function worldX(lng: number, zoom: number) {
  return ((lng + 180) / 360) * TILE * 2 ** zoom;
}
function worldY(lat: number, zoom: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** zoom;
}
function lngFromX(x: number, zoom: number) {
  return (x / (TILE * 2 ** zoom)) * 360 - 180;
}
function latFromY(y: number, zoom: number) {
  const n = Math.PI - (2 * Math.PI * y) / (TILE * 2 ** zoom);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export function MapView({ place, spots, onPerson, onSpot, onArea }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 390, h: 520 });
  const favIds = new Set(useFavorites().map((f) => f.id));
  const convoIds = new Set(useHdar((s) => s.liveConvos).map((c) => c.otherId));
  const inLive = useMapFocus((s) => s.liveIds);
  const focus = useMapFocus((s) => s.focus);
  const fly = useMapFocus((s) => s.fly);
  const [hl, setHl] = useState<string | null>(null);
  /** Bulle ouverte sur un profil (après « Voir sur la carte »). */
  const [card, setCard] = useState<string | null>(null);
  const pinned = useRef(false);
  // Personnes en Live et profils boostés : lus dans le battement commun (v138).
  const liveIdList = useTick((t) => t.live_ids);
  useEffect(() => { if (liveIdList) useMapFocus.setState({ liveIds: new Set(liveIdList) }); }, [liveIdList]);
  const act = useActivity();
  const boostedList = useTick((t) => t.boosted);
  const boosted = useMemo(() => new Set(boostedList ?? []), [boostedList]);
  const myBoost = useActiveBoost();
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 20_000); return () => window.clearInterval(t); }, []);
  const boostLeft = myBoost ? new Date(myBoost.ends_at).getTime() - tick : 0;
  const meBoosted = boostLeft > 0;
  const boostLabel = boostLeft >= 3_600_000 ? (boostLeft >= 86_400_000 ? `${Math.floor(boostLeft / 86_400_000)} j ${Math.floor((boostLeft % 86_400_000) / 3_600_000)} h` : `${Math.floor(boostLeft / 3_600_000)} h ${String(Math.floor((boostLeft % 3_600_000) / 60_000)).padStart(2, "0")}`) : `${Math.max(1, Math.ceil(boostLeft / 60_000))} min`;
  // Calques individuels (menu « couches ») ; les lieux partenaires sont un calque à part.
  const layers = useLayers((x) => x.layers);
  const setLayer = useLayers((x) => x.set);
  useEffect(() => useLayers.getState().init(), []);
  // Lieux membres + partenaires (hdar_places) toujours chargés ; les calques ne les masquent pas.
  // placesOn=true ne contourne PAS les calques OSM : outings/toilettes/transit suivent layers.*.
  const placesOn = true;
  const toiletsOn = layers.toilets;
  const outingsOn = layers.nature || layers.public;
  const transitOn = layers.station || layers.metro || layers.bus || layers.airport;
  const adsOn = layers.ads;
  const [placeId, setPlaceId] = useState<string | null>(() => {
    if (!import.meta.env.DEV || typeof location === "undefined") return null;
    return new URLSearchParams(location.search).get("fiche");
  });
  const [transitStop, setTransitStop] = useState<TransitStop | null>(() => (import.meta.env.DEV && typeof location !== "undefined" && location.search.includes("stopdemo") ? (location.search.includes("stopdemo=agde-bus") ? { ref: "osm:way/202628237", kind: "bus", name: "Gare SNCF", lat: 43.316946, lng: 3.4660526 } : location.search.includes("stopdemo=agde") ? { ref: "osm:node/agde", kind: "station", name: "Agde", lat: 43.3171, lng: 3.4659 } : { ref: "node/demo", kind: "station", name: "La Crau", lat: 43.1497, lng: 6.0735 }) : null));
  const [proposing, setProposing] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layersTip, setLayersTip] = useState(() => {
    try { return localStorage.getItem("hdar-layers-tip") !== "1"; } catch { return true; }
  });
  const dismissLayersTip = () => {
    try { localStorage.setItem("hdar-layers-tip", "1"); } catch { /* ignore */ }
    setLayersTip(false);
  };
  const [view, setView] = useState<View>({ lat: place.lat, lng: place.lng, zoom: place.slug === "ici" ? 15 : 13 });
  // First launch (no saved position): hide the default city until the GPS answers.
  const [finding, setFinding] = useState(place.slug !== "ici");
  const [you, setYou] = useState({ lat: place.lat, lng: place.lng });
  const [located, setLocated] = useState(false);
  const follow = useRef(true);
  const meetApi = useMeetLive((s) => s.api);
  const meetTarget = useMeetLive((s) => s.target);
  const meetFollow = useMeetLive((s) => s.follow);
  const meetOn = meetApi?.st?.status === "active" && !!meetTarget;
  const locked = useRef(false);
  const frame = useRef({ left: 0, top: 0, z: 13, scale: 1 });
  const pending = useHdar((s) => s.pendingSpot);
  const cancelSpot = useHdar((s) => s.cancelSpot);
  const onAreaRef = useRef(onArea);
  onAreaRef.current = onArea;

  const latKey = view.lat.toFixed(2);
  const lngKey = view.lng.toFixed(2);
  const uiLang = useLang((s) => s.lang);
  useEffect(() => {
    const lat = Number(latKey);
    const lng = Number(lngKey);
    const ctrl = new AbortController();
    const key = `${uiLang}:${latKey},${lngKey}`;
    const hit = areaCache.get(key);
    if (hit) { onAreaRef.current?.(hit); return; }
    // Nom de la ville dans la langue de l'appli : Photon (fr/en/de), sinon Nominatim avec accept-language
    // (1 requête/s max : délai plus long et cache par case de ~1 km).
    const photon = uiLang === "fr" || uiLang === "en" || uiLang === "de";
    const timer = window.setTimeout(() => {
      const req = photon
        ? fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=${uiLang}`, { signal: ctrl.signal })
            .then((r) => r.json())
            .then((data: { features?: Array<{ properties?: { city?: string; name?: string; county?: string } }> }) => {
              const props = data.features?.[0]?.properties;
              return props?.city || props?.county || props?.name;
            })
        : fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${lat}&lon=${lng}&accept-language=${uiLang}`, { signal: ctrl.signal })
            .then((r) => r.json())
            .then((d: { name?: string; address?: { city?: string; town?: string; village?: string; county?: string; state?: string } }) => {
              const a = d.address ?? {};
              return a.city || a.town || a.village || d.name || a.county || a.state;
            });
      void req
        .then((name) => { if (name) { areaCache.set(key, name); onAreaRef.current?.(name); } })
        .catch(() => undefined);
    }, photon ? 280 : 1100);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [latKey, lngKey, uiLang]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ zoom: number; dist: number; lat: number; lng: number; x: number; y: number } | null>(null);
  const anim = useRef(0);
  // Appui long (≈500 ms) sur la carte dézoomée : vol rapide vers ma position.
  const press = useRef<{ t: number; x: number; y: number; fired: boolean } | null>(null);
  const [pulseAt, setPulseAt] = useState(0);
  const [ring, setRing] = useState<{ x: number; y: number; k: number } | null>(null);
  const [live, setLive] = useState<LivePin[]>([]);
  // Vrai après la première réponse du serveur : pas de bandeau « Personne près de chez toi » pendant le chargement.
  const [liveReady, setLiveReady] = useState(false);
  const [nobodyClosed, setNobodyClosed] = useState(false);
  useEffect(() => setNobodyClosed(nobodyNearClosed()), []);
  // Activité anonyme des dernières 24 h (carreaux ~5 km) : la carte n'est jamais vide.
  const [recent, setRecent] = useState<Recent | null>(null);
  const [approx, setApprox] = useState<string | null>(null);
  // Géolocalisation refusée/indisponible → « Place-toi sur la carte » (épingle arrondie ~200 m).
  const [geoDenied, setGeoDenied] = useState(() => import.meta.env.DEV && typeof location !== "undefined" && location.search.includes("pindemo"));
  const [picking, setPicking] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const myPin = useHdar((s) => s.pin);
  const chosenMode = !!myPin && geoDenied;
  const [chosenIds, setChosenIds] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(() => { try { const v = sessionStorage.getItem("hdar-open-filters"); sessionStorage.removeItem("hdar-open-filters"); return !!v; } catch { return false; } });
  const mapFilters = usePremium((s) => (s.premium ? s.filters : null));
  const filterKey = JSON.stringify(mapFilters);
  const visible = useHdar((s) => !!(s.me.tonight && s.me.tonight.expiresAt > s.now));
  const mePseudo = useHdar((s) => s.me.pseudo);

  useEffect(() => {
    let stop = false;
    const load = () => {
      const f = usePremium.getState();
      return liveMap(f.premium ? f.filters : { minAge: null, maxAge: null, desires: [], places: [], iam: [], online: false, photo: false })
        .catch((e: Error) => {
          // Premium expiré : le serveur refuse les filtres, on repasse sans filtre.
          if (/premium_required/.test(e.message)) { usePremium.setState({ premium: false }); return liveMap({ minAge: null, maxAge: null, desires: [], places: [], iam: [], online: false, photo: false }); }
          throw e;
        })
        .then((rows) => {
          if (!stop) { setLive(rows); setLiveReady(true); }
          useMapFocus.setState({ pins: Object.fromEntries(rows.map((r) => [r.id, { lat: r.lat, lng: r.lng }])) });
          noticeLiveFavorites(rows);
        })
    };
    // Positions : 30 s au premier plan (pas de sonnette lat/lng — vie privée). Avant 15 s × N usagers saturait le pool.
    const end = startPoll(load, { every: 30_000, idle: 60_000 });
    return () => {
      stop = true;
      end();
    };
  }, [filterKey]);
  useEffect(() => void usePremium.getState().refresh(), []);
  // Arrivée via un lien « Partager mon live » : on centre sur la zone partagée.
  useEffect(() => { const n = consumeNear(); if (n) useMapFocus.setState({ fly: { lat: n.lat, lng: n.lng, zoom: 14, at: Date.now() } }); }, []);

  useEffect(() => {
    if (!visible) void goDark({ data: deviceId() }).catch(() => undefined);
  }, [visible]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const apply = () => setSize({ w: el.clientWidth || 390, h: Math.max(320, el.clientHeight) });
    apply();
    const obs = new ResizeObserver(apply);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  function askLocation() {
    follow.current = true;
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        track("geo_ok");
        applyFix(pos.coords.latitude, pos.coords.longitude, true);
      },
      () => {
        track("geo_no");
        setLocated(false);
        centerOnApproxCity();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
  }

  function applyFix(lat: number, lng: number, recenter: boolean, chosen = false) {
    if (!chosen) {
      setGeoDenied(false);
      if (useHdar.getState().pin) { useHdar.setState({ pin: null }); if (useHdar.getState().me.onboarded) void pinClear().catch(() => undefined); }
    }
    setYou({ lat, lng });
    setLocated(true);
    useHdar.setState({ here: { lat, lng } });
    void detectCountry(lat, lng);
    const first = !locked.current;
    if (first) {
      locked.current = true;
      setFinding(false);
      // Remember where the user is so the next launch opens right here.
      useHdar.setState({ cityId: "ici", customCenter: { lat, lng } });
      const mine = useHdar.getState().customSpots;
      if (mine.some((s) => s.lat == null || s.lng == null)) {
        useHdar.setState({
          customSpots: mine.map((s, i) =>
            s.lat == null || s.lng == null ? { ...s, lat: lat + 0.0014, lng: lng + 0.0014 * (i + 1) } : s,
          ),
        });
      }
    }
    const st = useHdar.getState();
    if (!st.me.onboarded) visitorPing(lat, lng);
    const tonight = st.me.tonight;
    if (tonight && tonight.expiresAt > Date.now()) {
      void pulse({
        data: {
          self: deviceId(),
          lat,
          lng,
          pseudo: st.me.pseudo || "Anonyme",
          desires: [...tonight.desires, ...(tonight.places ?? [])].filter(Boolean).join(","),
          hours: 3,
          note: tonight.note,
          chosen,
        },
      }).catch(() => undefined);
    }
    if (recenter && follow.current) setView((v) => ({ ...v, lat, lng, zoom: first ? 16 : v.zoom }));
  }

  useEffect(() => {
    track("map");
    const giveUp = window.setTimeout(() => setFinding(false), 7000);
    if (!navigator.geolocation) {
      setFinding(false);
      setGeoDenied(true);
      const pin = useHdar.getState().pin;
      if (pin) applyFix(pin.lat, pin.lng, true, true);
      return () => window.clearTimeout(giveUp);
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        track("geo_ok");
        applyFix(pos.coords.latitude, pos.coords.longitude, follow.current);
      },
      (err) => {
        track(err.code === 1 ? "geo_no" : "geo_timeout");
        setGeoDenied(true);
        const pin = useHdar.getState().pin;
        if (pin) { setFinding(false); applyFix(pin.lat, pin.lng, true, true); return; }
        setLocated(false);
        setFinding(false);
        centerOnApproxCity();
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 },
    );
    return () => {
      window.clearTimeout(giveUp);
      navigator.geolocation.clearWatch(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Position refusée et aucune position enregistrée : on centre sur la ville approximative (réseau). */
  function centerOnApproxCity() {
    if (locked.current || pinned.current || useHdar.getState().cityId === "ici") return;
    void approxGeo().then((g) => {
      if (!g || locked.current || pinned.current) return;
      track("geo_approx");
      setApprox(g.city);
      follow.current = false;
      setView((v) => ({ ...v, lat: g.lat, lng: g.lng, zoom: 12 }));
    });
  }

  const rLat = (located ? you.lat : view.lat).toFixed(1);
  const rLng = (located ? you.lng : view.lng).toFixed(1);
  useEffect(() => {
    let stop = false;
    const run = () => void recentActivity(Number(rLat), Number(rLng)).then((r) => !stop && setRecent(r));
    const t = window.setTimeout(run, 400);
    const id = window.setInterval(run, 120_000);
    return () => {
      stop = true;
      window.clearTimeout(t);
      window.clearInterval(id);
    };
  }, [rLat, rLng]);

  const [vector, setVector] = useState(() => typeof window !== "undefined" && !location.search.includes("rastermap"));
  const zoom = Math.min(17, Math.max(4, view.zoom));
  const z = Math.round(zoom);
  const scale = 2 ** (zoom - z);
  const cx = worldX(view.lng, z) * scale;
  const cy = worldY(view.lat, z) * scale;
  // Pendant la pose, on remonte le centre visuel pour que l'emplacement du mot reste au-dessus de la feuille.
  const poseOpen = usePetitMot((s) => s.sheet === "pose");
  const placing = usePetitMot((s) => s.placing);
  // Mode Placer : le mot au centre de la zone libre (sous les chips, au-dessus de la barre).
  const midY = placing ? (128 + size.h - 160) / 2 : poseOpen ? size.h * 0.32 : size.h / 2;
  const left = cx - size.w / 2;
  const top = cy - midY;
  const tilePx = TILE * scale;
  const x0 = Math.floor(left / tilePx);
  const x1 = Math.floor((left + size.w) / tilePx);
  const y0 = Math.floor(top / tilePx);
  const y1 = Math.floor((top + size.h) / tilePx);
  const max = 2 ** z;
  const tiles = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      if (x < 0 || y < 0 || x >= max || y >= max) continue;
      tiles.push({ x, y, left: x * tilePx - left, top: y * tilePx - top });
    }
  }

  // Session « Se retrouver » : garde les deux à l'écran (cadrage suivi, désactivé dès qu'on déplace la carte).
  const mA = meetOn ? meetApi?.me : null, mB = meetOn ? meetApi?.other : null;
  useEffect(() => {
    if (!meetOn || !meetFollow || !mA) return;
    follow.current = false;
    if (!mB) { setView((v) => ({ ...v, lat: mA.lat, lng: mA.lng, zoom: Math.max(v.zoom, 16) })); return; }
    // marges : radar flottant en haut (~100 px), barre du bas (~120 px)
    const padW = 140, padH = 300;
    let zz = 17;
    for (; zz > 4; zz -= 0.25) {
      const dx = Math.abs(worldX(mA.lng, zz) - worldX(mB.lng, zz));
      const dy = Math.abs(worldY(mA.lat, zz) - worldY(mB.lat, zz));
      if (dx <= size.w - padW && dy <= size.h - padH) break;
    }
    const cyw = (worldY(mA.lat, zz) + worldY(mB.lat, zz)) / 2 - 10; // un peu décalé vers le bas sous le radar
    setView({ lat: latFromY(cyw, zz), lng: (mA.lng + mB.lng) / 2, zoom: zz });
  }, [meetOn, meetFollow, mA?.lat, mA?.lng, mB?.lat, mB?.lng, size.w, size.h]);
  // Épingle : pulse régulier tant qu'on est visible (pas de GPS pour le déclencher).
  const tonightOn = useHdar((s) => !!(s.me.tonight && s.me.tonight.expiresAt > s.now));
  useEffect(() => {
    if (!chosenMode || !tonightOn || !myPin) return;
    const go = () => applyFix(myPin.lat, myPin.lng, false, true);
    const id = window.setInterval(go, 60_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenMode, tonightOn, myPin?.lat, myPin?.lng]);
  async function confirmPin() {
    if (pinBusy) return;
    setPinBusy(true);
    try {
      const at = import.meta.env.DEV && location.search.includes("pindemo") ? { lat: Math.round(view.lat * 500) / 500, lng: Math.round(view.lng * 500) / 500 } : await pinSet(view.lat, view.lng);
      useHdar.setState({ pin: at });
      setPicking(false);
      track("pin_set");
      applyFix(at.lat, at.lng, false, true);
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      pinToast(PIN_ERRORS[m] ?? (m || "Réessaie dans un instant"));
    } finally { setPinBusy(false); }
  }
  const project = (lat: number, lng: number) => ({
    x: worldX(lng, z) * scale - left,
    y: worldY(lat, z) * scale - top,
  });
  frame.current = { left, top, z, scale };
  // Vus récemment (< 48 h, hors ligne) + visiteurs anonymes, pour la fenêtre visible (clé arrondie, sondage 90 s).
  const vb = { s: latFromY((top + size.h) / scale, z), n: latFromY(top / scale, z), w: lngFromX(left / scale, z), e: lngFromX((left + size.w) / scale, z) };
  const q = (v: number) => (Math.round(v * 50) / 50).toFixed(2);
  const vbKey = zoom >= 9 ? [q(vb.s - 0.02), q(vb.w - 0.02), q(vb.n + 0.02), q(vb.e + 0.02)].join(",") : "";
  const onboardedMe = useHdar((s) => s.me.onboarded);
  const [past, setPast] = useState<{ people: RecentPin[]; visitors: VisitorBubble[] }>({ people: [], visitors: [] });
  useEffect(() => {
    if (!vbKey) { setPast({ people: [], visitors: [] }); return; }
    const [bs, bw, bn, be] = vbKey.split(",").map(Number);
    if (import.meta.env.DEV && location.search.includes("recentdemo")) {
      const c = { lat: (bs + bn) / 2, lng: (bw + be) / 2 };
      setPast({
        people: [{ id: "demo-r1", pseudo: "Max", lat: c.lat + 0.004, lng: c.lng - 0.008, h: 3 }, { id: "demo-r2", pseudo: "Lou", lat: c.lat - 0.012, lng: c.lng + 0.004, h: 11 }, { id: "demo-r3", pseudo: "Sam", lat: c.lat + 0.016, lng: c.lng + 0.012, h: 26 }],
        visitors: [{ lat: c.lat - 0.02, lng: c.lng - 0.01, n: 1, h: 2 }, { lat: c.lat + 0.03, lng: c.lng - 0.02, n: 2, h: 7 }],
      });
      return;
    }
    let stop = false;
    const run = () => void mapRecent({ s: bs, w: bw, n: bn, e: be }).then((r) => !stop && setPast(r)).catch(() => undefined);
    const t = window.setTimeout(run, 600);
    const id = window.setInterval(() => document.visibilityState === "visible" && run(), 90_000);
    return () => { stop = true; window.clearTimeout(t); window.clearInterval(id); };
  }, [vbKey]);
  const basePlaces = usePlaces(placesOn, vb, zoom);
  const toilets = useToilets(
    toiletsOn,
    {
      s: latFromY((top + size.h) / scale, z),
      n: latFromY(top / scale, z),
      w: lngFromX(left / scale, z),
      e: lngFromX((left + size.w) / scale, z),
    },
    zoom,
  );
  const outings = useOutings(
    outingsOn,
    {
      s: latFromY((top + size.h) / scale, z),
      n: latFromY(top / scale, z),
      w: lngFromX(left / scale, z),
      e: lngFromX((left + size.w) / scale, z),
    },
    zoom,
  );
  const transitAll = useTransit(
    transitOn,
    {
      s: latFromY((top + size.h) / scale, z),
      n: latFromY(top / scale, z),
      w: lngFromX(left / scale, z),
      e: lngFromX((left + size.w) / scale, z),
    },
    zoom,
  );
  const transit = transitAll.filter((st) => layers[st.kind as LayerKey] ?? true);
  const adsBox = {
    s: latFromY((top + size.h) / scale, z), n: latFromY(top / scale, z),
    w: lngFromX(left / scale, z), e: lngFromX((left + size.w) / scale, z),
  };
  const adsPins = useAdPins(adsOn && zoom >= 9, adsBox);
  // Par défaut : partenaires + lieux créés / tenus par des membres (bars, clubs, propositions…).
  // Calques publics importés (outings OSM, toilettes, transports, plages) : OFF jusqu'à activation.
  // Lieux importés (OSM : parcs, plages, drague, places, belvédères, transports…) : seulement si leur calque est coché.
  const OSM_KINDS = new Set(["airport", "beach", "bus", "cruising", "metro", "park", "garden", "promenade", "square", "station", "toilets", "viewpoint"]);
  const layerOfBase = (k: string): LayerKey => (k === "station" || k === "metro" || k === "bus" || k === "airport" ? k : layerOfPlace(k as never, false));
  const community = basePlaces.filter((pl) => pl.partner || !OSM_KINDS.has(pl.kind) || layers[layerOfBase(pl.kind)]);
  const osmLayered = [...outings, ...toilets].filter((pl) => layers[layerOfPlace(pl.kind, false)]);
  const places = [...community, ...osmLayered];
  const placeClusterPx = 44; // toujours grouper les pins proches ; à partir du zoom 14 on les écarte (spiderfy)
  const placeClusters: { key: string; x: number; y: number; lat: number; lng: number; items: typeof places }[] = [];
  for (const pl of places) {
    const pt = project(pl.lat, pl.lng);
    if (pt.x < -40 || pt.y < -40 || pt.x > size.w + 40 || pt.y > size.h + 40) continue;
    const near = placeClusterPx ? placeClusters.find((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < placeClusterPx) : undefined;
    if (near) {
      near.items.push(pl);
      const k = near.items.length;
      near.x += (pt.x - near.x) / k;
      near.y += (pt.y - near.y) / k;
      near.lat += (pl.lat - near.lat) / k;
      near.lng += (pl.lng - near.lng) / k;
    } else placeClusters.push({ key: `p-${pl.id}`, x: pt.x, y: pt.y, lat: pl.lat, lng: pl.lng, items: [pl] });
  }

  useEffect(() => {
    if (!focus || Date.now() - focus.at > 5000) return;
    // « Voir sur la carte » : rien d'automatique (GPS, ville approximative, cadrage du plus proche) ne doit reprendre la main.
    follow.current = false;
    pinned.current = true;
    autoFitted.current = true;
    setView((v) => ({ ...v, lat: focus.lat, lng: focus.lng }));
    animateTo(15);
    setHl(focus.id);
    setCard(focus.id);
    const t = setTimeout(() => setHl(null), 6000);
    useMapFocus.setState({ focus: null });
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  useEffect(() => {
    if (!fly || Date.now() - fly.at > 5000) return;
    follow.current = !!fly.mine;
    pinned.current = !fly.mine;
    autoFitted.current = true;
    const to = fly.mine ? you : fly;
    const f = fly;
    useMapFocus.setState({ fly: null });
    if (f.glide) {
      glide(to.lat, to.lng, f.zoom, () => { if (f.stop) setTransitStop(f.stop); else if (f.placeId) setPlaceId(f.placeId); });
      return;
    }
    setView((v) => ({ ...v, lat: to.lat, lng: to.lng }));
    animateTo(fly.zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fly]);

  const pinIdsKey = live.map((p) => p.id).sort().join(",");
  useEffect(() => {
    if (import.meta.env.DEV && location.search.includes("pindemo")) return setChosenIds(new Set(live.slice(0, 2).map((p) => p.id)));
    if (!pinIdsKey) return setChosenIds(new Set());
    const t = window.setTimeout(() => void posChosen(pinIdsKey.split(",")).then((ids) => setChosenIds(new Set(ids))).catch(() => undefined), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinIdsKey]);
  const pins = live.map((p) => ({
    id: p.id,
    pseudo: p.pseudo,
    hot: p.hot,
    premium: !!p.premium,
    at: { lat: p.lat, lng: p.lng },
  }));
  // DEV ?boostdemo : un profil boosté (Sam) et un normal (Léo) autour de toi, pour voir le rendu côté autres.
  if (import.meta.env.DEV && typeof location !== "undefined" && location.search.includes("boostdemo")) {
    pins.push({ id: "demo-boosted", pseudo: "Sam", hot: false, premium: false, at: { lat: you.lat + 0.0018, lng: you.lng + 0.0016 } },
      { id: "demo-normal", pseudo: "Léo", hot: false, premium: false, at: { lat: you.lat - 0.0016, lng: you.lng - 0.0018 } });
    if (!boosted.has("demo-boosted")) boosted.add("demo-boosted");
  }

  const meetFix = meetOn ? meetApi?.me ?? null : null;
  const meetOther = meetOn ? meetApi?.other ?? null : null;
  const youPx = meetFix ? project(meetFix.lat, meetFix.lng) : project(you.lat, you.lng);
  const otherPx = meetOther ? project(meetOther.lat, meetOther.lng) : null;
  const accPx = meetFix ? Math.abs(project(meetFix.lat + meetFix.acc / 111320, meetFix.lng).y - youPx.y) : 0;
  const face = zoom >= 10.5 ? 46 : 34;

  // Group pins that would overlap on screen (only matters when zoomed out).
  const clusterPx = zoom < 12 ? 56 : 8; // personnes : bulle jusqu'au zoom 12, puis écarte les superpositions
  const clusters: { key: string; x: number; y: number; lat: number; lng: number; pins: typeof pins }[] = [];
  for (const pin of pins) {
    const pt = project(pin.at.lat, pin.at.lng);
    const near = clusterPx ? clusters.find((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < clusterPx) : undefined;
    if (near) {
      near.pins.push(pin);
      const k = near.pins.length;
      near.x += (pt.x - near.x) / k;
      near.y += (pt.y - near.y) / k;
      near.lat += (pin.at.lat - near.lat) / k;
      near.lng += (pin.at.lng - near.lng) / k;
    } else {
      clusters.push({ key: `c-${pin.id}`, x: pt.x, y: pt.y, lat: pin.at.lat, lng: pin.at.lng, pins: [pin] });
    }
  }

  // Places (lieux) cluster too when zoomed out; numbered groups split as you zoom in.
  const spotClusterPx = zoom < 15 ? 48 : 0;
  const spotClusters: { key: string; x: number; y: number; lat: number; lng: number; items: LiveSpot[] }[] = [];
  for (const spot of spots.filter((sp) => sp.creator || sp.live)) {
    const pt = project(spot.lat, spot.lng);
    const glowing = (spot.boostedUntil ?? 0) > Date.now();
    const near = spotClusterPx && !glowing
      ? spotClusters.find((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < spotClusterPx)
      : undefined;
    if (near) {
      near.items.push(spot);
      const k = near.items.length;
      near.x += (pt.x - near.x) / k;
      near.y += (pt.y - near.y) / k;
      near.lat += (spot.lat - near.lat) / k;
      near.lng += (spot.lng - near.lng) / k;
    } else {
      spotClusters.push({ key: `s-${spot.id}`, x: pt.x, y: pt.y, lat: spot.lat, lng: spot.lng, items: [spot] });
    }
  }

  // Nearest connected person, measured from where you are.
  const nearest = live.reduce<{ pin: LivePin; d: number } | null>((best, p) => {
    const d = haversine(you, p);
    return !best || d < best.d ? { pin: p, d } : best;
  }, null);
  const halfViewM = (156543.03392 * Math.cos((view.lat * Math.PI) / 180) * (Math.min(size.w, size.h) / 2 - 40)) / 2 ** zoom;
  const nearestHidden = nearest != null && nearest.d > halfViewM;
  // Personne à moins de 30 km : bandeau « Personne près de chez toi » (discuter, créer un salon, être prévenu).
  const nobodyNear = liveReady && (!nearest || nearest.d > NEAR_M) && !finding && !meetOn && !(geoDenied && !myPin) && !picking && !nobodyClosed
    && !(import.meta.env.DEV && typeof location !== "undefined" && /pindemo|tip=/.test(location.search));

  /** Zooms out (centred on you) until the nearest connected person is on screen. */
  function fitNearest() {
    if (!nearest) return;
    const half = Math.max(60, Math.min(size.w, size.h) / 2 - 40);
    const target = Math.log2((156543.03392 * Math.cos((you.lat * Math.PI) / 180) * half) / (nearest.d * 1.15));
    follow.current = false;
    setView((v) => ({ ...v, lat: you.lat, lng: you.lng }));
    animateTo(Math.min(16, Math.max(4, target)));
  }

  // Never open on an empty map: once located, zoom out to the nearest person if needed.
  const autoFitted = useRef(false);
  useEffect(() => {
    if (autoFitted.current || finding || !nearestHidden) return;
    autoFitted.current = true;
    fitNearest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding, nearestHidden]);

  useEffect(() => {
    if (pins.length === 0 && !finding && !visible && !meetOn && !(geoDenied && !myPin) && !picking) track("empty_map");
  }, [pins.length, finding, visible, meetOn, geoDenied, myPin, picking]);

  /** Vol rapide (≈0,8 s) vers ma position, zoom élevé. Sans position connue : localisation habituelle. */
  function flyToMe() {
    try { navigator.vibrate?.(15); } catch { /* pas de vibreur */ }
    const from = viewRef.current;
    // Bascule : zoomé (≥ 14) → vue d'ensemble de la ville (zoom 11) centrée sur la vue actuelle.
    const out = from.zoom >= 14;
    if (!out && !located) { askLocation(); return; }
    cancelAnimationFrame(anim.current);
    follow.current = !out;
    const to = out ? { lat: from.lat, lng: from.lng, zoom: 11 } : { lat: you.lat, lng: you.lng, zoom: 16 };
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 800);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      setView({ lat: from.lat + (to.lat - from.lat) * e, lng: from.lng + (to.lng - from.lng) * e, zoom: from.zoom + (to.zoom - from.zoom) * e });
      if (k < 1) anim.current = requestAnimationFrame(step);
      else if (!out) setPulseAt(Date.now());
    };
    anim.current = requestAnimationFrame(step);
  }
  const cancelPress = () => { setRing(null); if (press.current && !press.current.fired) { clearTimeout(press.current.t); press.current = null; } };

  /** Vol type GPS : centre interpolé, zoom qui « plonge » selon la distance puis remonte (≈1,4 s). */
  function glide(lat: number, lng: number, nextZoom: number, done?: () => void) {
    cancelAnimationFrame(anim.current);
    const a = viewRef.current;
    const z1 = Math.min(17, Math.max(4, nextZoom));
    const dKm = Math.hypot((lat - a.lat) * 111, (lng - a.lng) * 111 * Math.cos((lat * Math.PI) / 180));
    const zMid = Math.max(4, Math.min(a.zoom, z1) - Math.max(0, Math.log2(Math.max(1, dKm)) - 1.5));
    const dur = dKm < 2 ? 600 : 1400;
    if (typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setView((v) => ({ ...v, lat, lng, zoom: z1 }));
      done?.();
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      const base = a.zoom + (z1 - a.zoom) * e;
      const dip = Math.sin(Math.PI * k) * Math.max(0, Math.min(a.zoom, z1) - zMid);
      setView((v) => ({ ...v, lat: a.lat + (lat - a.lat) * e, lng: a.lng + (lng - a.lng) * e, zoom: base - dip }));
      if (k < 1) anim.current = requestAnimationFrame(step);
      else done?.();
    };
    anim.current = requestAnimationFrame(step);
  }

  function animateTo(nextZoom: number) {
    cancelAnimationFrame(anim.current);
    const from = viewRef.current.zoom;
    const to = Math.min(17, Math.max(4, nextZoom));
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 280);
      const eased = 1 - (1 - k) ** 3;
      setView((v) => ({ ...v, zoom: from + (to - from) * eased }));
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }

  return (
    <div
      ref={box}
      className="relative h-full min-h-0 overflow-hidden bg-[#0c1014]"
      style={{ touchAction: "none", WebkitTouchCallout: "none" }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const pts = [...pointers.current.values()];
        const current = viewRef.current;
        if (pts.length >= 2) {
          gesture.current = {
            zoom: current.zoom,
            dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
            lat: current.lat,
            lng: current.lng,
            x: (pts[0].x + pts[1].x) / 2,
            y: (pts[0].y + pts[1].y) / 2,
          };
        } else {
          gesture.current = { zoom: current.zoom, dist: 0, lat: current.lat, lng: current.lng, x: e.clientX, y: e.clientY };
        }
        cancelPress();
        if (pts.length === 1 && !useHdar.getState().pendingSpot && usePetitMot.getState().sheet !== "pose" && box.current) {
          const p = { t: 0, x: e.clientX, y: e.clientY, fired: false };
          p.t = window.setTimeout(() => { p.fired = true; setRing(null); flyToMe(); }, 500);
          press.current = p;
          const r = box.current.getBoundingClientRect();
          setRing({ x: e.clientX - r.left, y: e.clientY - r.top, k: Date.now() });
        }
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (press.current && (pointers.current.size > 1 || Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8)) cancelPress();
        if (press.current?.fired) return; // le vol est en cours : on ne fait pas glisser la carte
        const start = gesture.current;
        if (!start) return;
        const pts = [...pointers.current.values()];
        if (pts.length >= 2) {
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
          const mx = (pts[0].x + pts[1].x) / 2;
          const my = (pts[0].y + pts[1].y) / 2;
          const nextZoom = Math.min(17, Math.max(4, start.zoom + Math.log2(dist / start.dist)));
          const z0 = Math.round(start.zoom);
          const s0 = 2 ** (start.zoom - z0);
          const dx = mx - start.x;
          const dy = my - start.y;
          setView({
            zoom: nextZoom,
            lng: lngFromX(worldX(start.lng, z0) - dx / s0, z0),
            lat: latFromY(worldY(start.lat, z0) - dy / s0, z0),
          });
          return;
        }
        if (start.dist !== 0) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.hypot(dx, dy) > 14) { follow.current = false; if (useMeetLive.getState().follow) useMeetLive.setState({ follow: false }); }
        const z0 = Math.round(start.zoom);
        const s0 = 2 ** (start.zoom - z0);
        setView({
          zoom: start.zoom,
          lng: lngFromX(worldX(start.lng, z0) - dx / s0, z0),
          lat: latFromY(worldY(start.lat, z0) - dy / s0, z0),
        });
      }}
      onPointerUp={(e) => {
        const longPressed = !!press.current?.fired;
        cancelPress();
        if (pointers.current.size <= 1) press.current = null;
        const start = longPressed ? null : gesture.current;
        pointers.current.delete(e.pointerId);
        const waiting = useHdar.getState().pendingSpot;
        const placing = usePetitMot.getState().sheet === "pose";
        if ((waiting || placing) && start && start.dist === 0 && pointers.current.size === 0 && box.current) {
          const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
          const target = e.target as HTMLElement;
          if (moved < 16 && !target.closest("button")) {
            const rect = box.current.getBoundingClientRect();
            const f = frame.current;
            const lat = latFromY((f.top + (e.clientY - rect.top)) / f.scale, f.z);
            const lng = lngFromX((f.left + (e.clientX - rect.left)) / f.scale, f.z);
            if (waiting) useHdar.getState().dropSpot(lat, lng);
            else dropPetitMotDraft({ lat, lng });
          }
        }
        if (pointers.current.size === 0) gesture.current = null;
      }}
      onPointerCancel={(e) => {
        cancelPress();
        press.current = null;
        pointers.current.delete(e.pointerId);
        gesture.current = null;
      }}
    >
      {vector && <VectorBase lat={view.lat} lng={view.lng} zoom={zoom} w={size.w} h={size.h} onFail={() => setVector(false)} />}
      {!vector && tiles.map((tile) => (
        <img
          key={`${z}-${tile.x}-${tile.y}`}
          alt=""
          draggable={false}
          src={`/tiles/plan/${z}/${tile.x}/${tile.y}.png`}
          className="map-tile pointer-events-none absolute max-w-none"
          style={{ left: tile.left, top: tile.top, width: tilePx, height: tilePx }}
        />
      ))}
      {pins.length < 3 &&
        (recent?.cells ?? []).map((c) => {
          const pt = project(c.lat, c.lng);
          if (pt.x < -60 || pt.y < -60 || pt.x > size.w + 60 || pt.y > size.h + 60) return null;
          const d = Math.max(28, Math.min(140, (5000 / ((156543.03392 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** zoom)) * 0.6));
          return (
            <span key={`r${c.lat}-${c.lng}`} className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2" style={{ left: pt.x, top: pt.y }}>
              <span className="block animate-pulse rounded-full bg-[#FA6F6C]/25 shadow-[0_0_28px_rgba(250,111,108,.55)]" style={{ width: d, height: d, opacity: Math.max(0.35, 1 - c.h / 24) }} />
              {zoom >= 9 && (
                <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded-full bg-night/80 px-2 py-0.5 text-[10px] whitespace-nowrap text-muted">
                  {c.n} {c.n > 1 ? "actifs" : "actif"} · {agoLabel(c.h)}
                </span>
              )}
            </span>
          );
        })}
      {past.visitors.map((v) => {
        const pt = project(v.lat, v.lng);
        if (pt.x < -40 || pt.y < -40 || pt.x > size.w + 40 || pt.y > size.h + 40) return null;
        return (
          <button key={`v${v.lat},${v.lng}`} type="button" aria-label="Quelqu'un traîne par ici (Discret, sans profil)"
            className="absolute z-[8] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center" style={{ left: pt.x, top: pt.y, opacity: Math.max(0.45, 1 - v.h / 60) }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (useHdar.getState().me.onboarded) toast("Un Discret, sans profil 👀 · liste dans « en ligne »");
              else { toast("Crée ton profil pour qu'on te voie aussi 👋"); useHdar.setState({ sheet: "gate" }); }
            }}>
            <span className="grid size-7 place-items-center rounded-full border border-dashed border-[#8b7cff]/70 bg-[#8b7cff]/20 text-[13px] shadow-[0_0_14px_rgba(139,124,255,.45)]">👤</span>
            {zoom >= 12 && <span className="mt-0.5 rounded-full bg-night/80 px-1.5 py-px text-[9px] whitespace-nowrap text-[#c4b5fd]">Quelqu'un traîne par ici{v.n > 1 ? ` (${v.n})` : ""}</span>}
          </button>
        );
      })}
      {past.people.filter((p) => !live.some((l) => l.id === p.id)).map((p) => {
        const pt = project(p.lat, p.lng);
        if (pt.x < -40 || pt.y < -40 || pt.x > size.w + 40 || pt.y > size.h + 40) return null;
        const d = Math.round(face * 0.8);
        return (
          <span key={`p${p.id}`} className="contents">
            <button type="button" data-act="recent" aria-label={`${p.pseudo}, vu ${agoLabel(p.h)}`}
              className="absolute z-[9] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-2 border-[#4a4a58] bg-surface opacity-70 grayscale"
              style={{ left: pt.x, top: pt.y, width: d, height: d }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => useHdar.getState().openProfile(p.id, p.pseudo)}>
              <PinFace id={p.id} pseudo={p.pseudo} />
            </button>
            {zoom >= 11 && <span className="pointer-events-none absolute z-[9] -translate-x-1/2 rounded-full bg-night/85 px-1.5 py-px text-[9px] whitespace-nowrap text-muted" style={{ left: pt.x, top: pt.y + d / 2 + 1 }}>vu {agoLabel(p.h)}</span>}
          </span>
        );
      })}
      <PetitMotsLayer project={project} box={vb} zoom={zoom} w={size.w} h={size.h} />
      <PetitMotDraft project={project} zoom={zoom} />
      {nobodyNear && (
        <NobodyNear at={you} visible={visible} onClose={() => setNobodyClosed(true)}
          nearest={nearest && nearestHidden ? bucketDistance(nearest.d) : null} onNearest={fitNearest}>
          {approx && <p className="mt-1.5 text-xs text-muted">📍 Position approximative : {approx}</p>}
          {!onboardedMe && <MapCityTeaser />}
        </NobodyNear>
      )}
      {nearest && nearestHidden && !finding && !nobodyNear && (
        <button
          type="button"
          className="absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-full bg-night/90 px-4 py-2 text-xs text-ink"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={fitNearest}
        >
          {t("La personne la plus proche")} : {bucketDistance(nearest.d)} · <span className="text-signal">Voir</span>
        </button>
      )}
      {finding && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-night">
          <span className="relative block size-12 rounded-full">
            <span className="ping-ring rounded-full" />
            {meBoosted ? (
          <>
            <span className="partner-glow absolute top-1/2 left-1/2 size-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[#fbbf24] bg-gradient-to-br from-[#FA6F6C] to-[#f472b6]" />
            <span className="absolute top-1/2 left-1/2 mt-7 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#FA6F6C] to-[#fbbf24] px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap text-night shadow">🚀 Boosté</span>
          </>
        ) : (
          <span className="absolute top-1/2 left-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-signal" />
        )}
          </span>
          <p className="text-sm text-muted">Localisation…</p>
        </div>
      )}
      {ring && <svg key={ring.k} aria-hidden className="press-ring pointer-events-none absolute z-40 size-16 -translate-x-1/2 -translate-y-1/2" style={{ left: ring.x, top: ring.y }} viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="rgba(0,0,0,.25)" stroke="rgba(255,255,255,.25)" strokeWidth="4" /><circle cx="32" cy="32" r="26" fill="none" stroke="#FA6F6C" strokeWidth="4" strokeLinecap="round" strokeDasharray="164" strokeDashoffset="164" transform="rotate(-90 32 32)" /></svg>}
      {meetOn && meetFix && otherPx && (
        <svg aria-hidden className="pointer-events-none absolute inset-0 z-[11] size-full overflow-visible">
          <line x1={youPx.x} y1={youPx.y} x2={otherPx.x} y2={otherPx.y} stroke="#fff" strokeOpacity=".85" strokeWidth="2.5" strokeDasharray="6 6" strokeLinecap="round" />
        </svg>
      )}
      {meetOn && meetFix && <span aria-hidden className="pointer-events-none absolute z-[9] -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-300/60 bg-sky-400/15" style={{ left: youPx.x, top: youPx.y, width: Math.max(16, accPx * 2), height: Math.max(16, accPx * 2) }} />}
      {meetOn && meetFix && (
        <span data-act="meet-me-dot" aria-hidden className="pointer-events-none absolute z-[24] size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-sky-500 shadow-[0_0_10px_2px_rgba(56,189,248,.7)]" style={{ left: youPx.x, top: youPx.y }} />
      )}
      {meetOn && otherPx && meetTarget && (
        <span data-act="meet-other-dot" className="pointer-events-none absolute z-[23] -translate-x-1/2 -translate-y-1/2" style={{ left: otherPx.x, top: otherPx.y }}>
          <span className="meet-dot-glow absolute top-1/2 left-1/2 size-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#FA6F6C]/35" />
          <span className="relative grid size-7 place-items-center overflow-hidden rounded-full border-[3px] border-white bg-[#FA6F6C] text-xs font-extrabold text-white shadow-[0_0_16px_4px_rgba(250,111,108,.8)]">
            {meetTarget.photo ? <img src={meetTarget.photo} alt="" className="size-full object-cover" /> : <bdi>{meetTarget.pseudo.slice(0, 1).toUpperCase()}</bdi>}
          </span>
        </span>
      )}
      {located && pulseAt > 0 && <span key={pulseAt} aria-hidden className="me-pulse pointer-events-none absolute z-10 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-signal" style={{ left: youPx.x, top: youPx.y }} />}
      <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: youPx.x, top: youPx.y }}>
        <span className={"radar-sweep block size-48 " + (visible ? "radar-green" : "radar-red")} />
        {visible ? (
          <>
            <span className="radar-wave" /><span className="radar-wave w2" />
            <span data-testid="me-pin" className={"pop-in absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-[3px] bg-surface " + (meBoosted ? "partner-glow size-14 border-[#fbbf24]" : "size-11 border-[#3ddc97] shadow-[0_0_18px_rgba(61,220,151,.8)]")}>
              <PinFace id={deviceId()} pseudo={mePseudo || "Moi"} />
            </span>
            {meBoosted && <span className="absolute top-1/2 left-1/2 z-[1] grid size-4 -translate-x-1/2 translate-y-5 place-items-center rounded-full bg-gradient-to-r from-[#FA6F6C] to-[#fbbf24] text-night shadow"><Rocket className="size-2.5" strokeWidth={2.5} /></span>}
          </>
        ) : (
          // Caché : pas de pin, juste un repère discret de ta position (visible par toi seul).
          <span className="absolute top-1/2 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-400/80" />
        )}
      </div>
      {clusters.map((c) => {
        if (c.x < -40 || c.y < -40 || c.x > size.w + 40 || c.y > size.h + 40) return null;
        if (c.pins.length === 1 || zoom >= 12) {
          const offs = spiderfyOffsets(c.pins.length);
          return (
            <span key={c.key} className="contents">
            {c.pins.map((pin, pi) => {
          const pinX = c.x + offs[pi].dx, pinY = c.y + offs[pi].dy;
          const live = inLive.has(pin.id), convo = convoIds.has(pin.id), fav = favIds.has(pin.id);
          return (
            <span key={pin.id} className="contents">
            {(live || hl === pin.id) && <span className={`pointer-events-none absolute z-[19] -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-2 ${hl === pin.id ? "border-[#A1E3C3]" : "border-red-500"}`} style={{ left: pinX, top: pinY, width: face + 10, height: face + 10 }} />}
            {live && <span className="pointer-events-none absolute z-[19] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-red-500" style={{ left: pinX, top: pinY, width: face + 4, height: face + 4 }} />}
            {chosenIds.has(pin.id) && (
              <span aria-label="Position choisie" title="Position choisie" className="pointer-events-none absolute z-[22] grid size-4 place-items-center rounded-full bg-night text-[#FACC15] ring-1 ring-[#FACC15]/70" style={{ left: pinX - face / 2 - 4, top: pinY + face / 2 - 12 }}>
                <MapPinned className="size-2.5" strokeWidth={2.5} />
              </span>
            )}
            {(live || convo || fav) && (
              <span className="pointer-events-none absolute z-[22] flex items-center gap-px" style={{ left: pinX + face / 2 - 10, top: pinY - face / 2 - 6 }}>
                {live && <span className="flex size-4 items-center justify-center rounded-full bg-red-500 text-[9px] text-white shadow" aria-label="En Live">🎥</span>}
                {convo && <span className="flex size-4 items-center justify-center rounded-full bg-[#A1E3C3] text-[9px] shadow" aria-label="Conversation">💬</span>}
                {fav && <span className="flex size-4 items-center justify-center rounded-full bg-amber-400 text-[9px] shadow" aria-label="Favori">⭐</span>}
              </span>
            )}
            <button
              type="button"
              data-act="live"
              data-id={pin.id}
              data-pseudo={pin.pseudo}
              aria-label={`Voir le profil de ${pin.pseudo}${favIds.has(pin.id) ? " (favori)" : ""}`}
              className={
                "absolute z-20 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-2 bg-surface " +
                (hl === pin.id ? "border-[#A1E3C3] ring-4 ring-[#A1E3C3]/60 z-[23] " : favIds.has(pin.id) ? "border-amber-400 ring-2 ring-amber-400/50 " : "border-white ") +
                (boosted.has(pin.id) ? "partner-glow z-[21] " : pin.hot ? "pin-hot" : "")
              }
              style={{ left: pinX, top: pinY, width: boosted.has(pin.id) ? face * 1.25 : face, height: boosted.has(pin.id) ? face * 1.25 : face, borderColor: boosted.has(pin.id) ? "#fbbf24" : undefined }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => useHdar.getState().openProfile(pin.id, pin.pseudo)}
            >
              <PinFace id={pin.id} pseudo={pin.pseudo} />
              {pin.premium && <PremiumBadge className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 scale-75 !px-1" />}
            </button>
            {card === pin.id && (
              <span className="absolute z-[30] -translate-x-1/2 -translate-y-full" style={{ left: pinX, top: pinY - face / 2 - 10 }} onPointerDown={(e) => e.stopPropagation()}>
                <span className="relative flex items-center gap-2 rounded-2xl border border-[#A1E3C3]/60 bg-night/95 py-1.5 pe-1.5 ps-3 whitespace-nowrap shadow-[0_0_24px_rgba(161,227,195,.45)]">
                  <b className="font-display text-sm">{pin.pseudo}</b>
                  <button type="button" className="rounded-full bg-signal px-2.5 py-1 text-xs font-bold text-night" onClick={() => useHdar.getState().openProfile(pin.id, pin.pseudo)}>Voir le profil</button>
                  <button type="button" aria-label="Fermer" className="px-1 text-muted" onClick={() => setCard(null)}>✕</button>
                  <span className="absolute -bottom-1.5 left-1/2 size-3 -translate-x-1/2 rotate-45 border-e border-b border-[#A1E3C3]/60 bg-night/95" />
                </span>
              </span>
            )}
            {boosted.has(pin.id) && <span className="pointer-events-none absolute z-[22] grid size-4 -translate-x-1/2 place-items-center rounded-full bg-gradient-to-r from-[#FA6F6C] to-[#fbbf24] text-night shadow" style={{ left: pinX, top: pinY + face / 2 - 2 }}><Rocket className="size-2.5" strokeWidth={2.5} /></span>}
            </span>
          );
            })}
            </span>
          );
        }
        // Zoomed out: people close together become one glowing bubble showing where it's busy.
        const n = c.pins.length;
        const d = Math.min(76, 40 + n * 4);
        return (
          <button
            key={c.key}
            type="button"
            aria-label={`${n} personnes visibles ici, zoomer`}
            className="cluster-glow absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-signal font-display font-extrabold text-night"
            style={{ left: c.x, top: c.y, width: d, height: d }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              follow.current = false;
              setView((v) => ({ ...v, lat: c.lat, lng: c.lng }));
              animateTo(Math.max(viewRef.current.zoom + 2, 12));
            }}
          >
            {n}
          </button>
        );
      })}
      {adsPins.map((a) => {
        const pt = project(a.lat, a.lng);
        if (pt.x < -30 || pt.y < -30 || pt.x > size.w + 30 || pt.y > size.h + 30) return null;
        return (
          <button key={"ad" + a.id} type="button" aria-label={`Annonce : ${a.title}`} onClick={() => useHdar.getState().openAnnonces(a.id)}
            style={{ left: pt.x, top: pt.y }}
            className={"absolute z-10 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-night/90 text-sm " + (a.boosted ? "border-[#fbbf24] shadow-[0_0_14px_rgba(251,191,36,.6)]" : "border-signal")}>
            {AD_CATEGORIES.find((c) => c.id === a.category)?.icon ?? "📌"}
          </button>
        );
      })}
      {transit.map((st) => {
        const pt = project(st.lat, st.lng);
        if (pt.x < -30 || pt.y < -30 || pt.x > size.w + 30 || pt.y > size.h + 30) return null;
        return <TransitPin key={st.ref} s={st} x={pt.x} y={pt.y} onOpen={() => setTransitStop(st)} />;
      })}
      {placeClusters.map((c) => {
        if (c.items.length > 1 && zoom < 14) {
          const d = Math.min(52, 26 + c.items.length * 2);
          return (
            <button
              key={c.key}
              type="button"
              aria-label={`${c.items.length} lieux permanents ici, zoomer`}
              className="absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-emerald-300/70 bg-night/85 text-xs font-bold text-emerald-200"
              style={{ left: c.x, top: c.y, width: d, height: d }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                follow.current = false;
                setView((v) => ({ ...v, lat: c.lat, lng: c.lng }));
                animateTo(Math.min(17, Math.max(viewRef.current.zoom + 2, 14)));
              }}
            >
              {c.items.length}
              {c.items.some((x) => act.places.has(x.id)) && (
                <span className="absolute -top-0.5 -end-0.5 size-3 rounded-full border-2 border-night bg-signal" />
              )}
            </button>
          );
        }
        const offs = spiderfyOffsets(c.items.length);
        return (
          <span key={c.key} className="contents">
            {c.items.map((pl, i) => {
        const k = PLACE_KINDS[pl.kind];
        const paid = isPaidPartner(pl);
        const venueGuess = pl.venue ?? venueOf(pl.kind);
        const isDiscover = !paid && (pl.listing === "discover" || pl.listing === "partner" || pl.kind === "bar" || pl.kind === "club" || pl.kind === "sauna" || venueGuess === "shop" || venueGuess === "exchange");
        const isPartner = paid;
        const commercial = isPartner || isDiscover;
        const venue: VenueKind | null = commercial ? venueGuess : null;
        const pinColor = pl.pro_boost ? "#fbbf24" : venue ? venueColor(venue) : k.color;
        const pinIcon = venue ? venueIcon(venue) : k.icon;
        const status = isPartner ? t("Partenaire") : isDiscover ? t("Lieu à découvrir") : t(k.label);
        return (
          <button
            key={pl.id}
            type="button"
            data-listing={isPartner ? "partner" : isDiscover ? "discover" : undefined}
            data-venue={venue ?? undefined}
            data-place-id={pl.id}
            aria-label={`${status} : ${pl.name}`}
            className={"absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-night/90 text-sm shadow " + (pl.pro_boost ? "venue-glow z-[16] size-12" : isPartner ? "venue-glow z-[15] size-10" : isDiscover ? "z-[15] size-10" : "z-10 size-8")}
            style={{ left: c.x + offs[i].dx, top: c.y + offs[i].dy, borderColor: pinColor, boxShadow: isPartner || pl.pro_boost ? `0 0 12px 3px ${pinColor}cc, 0 0 26px 8px ${pinColor}66` : undefined }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setPlaceId(pl.id)}
          >
            {pinIcon}
            {isPartner && (
              <span className="absolute -bottom-0.5 -end-0.5 flex size-3.5 items-center justify-center rounded-full border border-night bg-white text-[8px] font-black leading-none text-night" aria-hidden>✓</span>
            )}
            {act.places.has(pl.id) && <span className="absolute -top-1 -end-1 size-3 rounded-full border-2 border-night bg-signal" />}
          </button>
        );
            })}
          </span>
        );
      })}
      {spotClusters.map((c) => {
        if (c.x < -40 || c.y < -40 || c.x > size.w + 40 || c.y > size.h + 40) return null;
        if (c.items.length > 1) {
          const n = c.items.length;
          const d = Math.min(64, 30 + n * 4);
          return (
            <button
              key={c.key}
              type="button"
              aria-label={`${n} lieux ici, zoomer`}
              className="absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl border-2 border-spot bg-night/95 font-display text-sm font-extrabold text-ink shadow-lg"
              style={{ left: c.x, top: c.y, width: d, height: d }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                follow.current = false;
                setView((v) => ({ ...v, lat: c.lat, lng: c.lng }));
                animateTo(Math.min(17, Math.max(viewRef.current.zoom + 2, 14)));
              }}
            >
              📍{n}
            </button>
          );
        }
        const spot = c.items[0];
        const glow = (spot.boostedUntil ?? 0) > Date.now();
        const compact = zoom < 13 && !glow;
        return (
          <button
            key={spot.id}
            type="button"
            data-act="join"
            data-id={spot.id}
            aria-label={`Lieu : ${spot.title}${act.unread.has(spot.id) ? " (nouveaux messages)" : act.fresh.has(spot.id) ? " (nouveau)" : ""}`}
            className={
              (compact
                ? "absolute z-20 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-spot bg-night/90 text-xs"
                : "absolute z-20 flex h-8 max-w-40 -translate-x-1/2 -translate-y-1/2 items-center rounded-full border border-spot bg-night/90 px-3 text-xs text-ink") +
              (act.fresh.has(spot.id) ? " spot-fresh" : "") +
              (glow ? " partner-glow !z-[22] border-2 font-bold" : "")
            }
            style={{ left: c.x, top: c.y }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onSpot(spot.id)}
          >
            {compact ? "📍" : <span className="truncate">{glow ? "✨ " : ""}{spot.title}</span>}
            {act.fresh.has(spot.id) && !compact && (
              <span className="ms-1.5 shrink-0 rounded-full bg-spot px-1.5 text-[10px] font-bold text-night">nouveau</span>
            )}
            {act.unread.has(spot.id) && (
              <span className="absolute -top-1 -end-1 size-3 rounded-full border-2 border-night bg-signal" />
            )}
          </button>
        );
      })}
      <button
        type="button"
        className="absolute top-3 start-3 z-30 flex size-11 items-center justify-center rounded-full bg-night/90 text-ink"
        aria-label={located ? "Recentrer" : "Me localiser"}
        onClick={askLocation}
      >
        <LocateFixed className="size-5" />
      </button>
      {chosenMode && !picking && located && (
        <button type="button" data-act="my-pin-badge" onPointerDown={(e) => e.stopPropagation()} onClick={() => { setPicking(true); follow.current = false; }}
          className="absolute z-[24] flex -translate-x-1/2 items-center gap-1 rounded-full border border-[#FACC15]/60 bg-night/90 px-2 py-0.5 text-[11px] font-bold whitespace-nowrap text-[#FACC15] shadow" style={{ left: youPx.x, top: youPx.y + 34 }}>
          <MapPinned className="size-3 shrink-0" strokeWidth={2.5} />Position choisie
        </button>
      )}
      {geoDenied && !myPin && !picking && !finding && !meetOn && (
        <div data-act="pin-cta" data-tip-bubble onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 end-3 start-[4.25rem] z-30 mx-auto max-w-[22rem] rounded-2xl border border-[#FACC15]/40 bg-night/92 p-3 shadow-xl backdrop-blur">
          <p className="flex items-center gap-2 font-display text-sm font-bold"><MapPinned className="size-4 shrink-0 text-[#FACC15]" strokeWidth={2} />Ta position n'est pas partagée</p>
          <p className="mt-0.5 text-xs text-muted">Choisis ton coin pour voir qui est autour et rejoindre le chat du quartier.</p>
          <button type="button" data-act="pin-start" onClick={() => { setPicking(true); follow.current = false; setView((v) => ({ ...v, zoom: Math.max(v.zoom, 13) })); }}
            className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#FACC15] text-sm font-extrabold text-night">
            <MapPinned className="size-4 shrink-0" strokeWidth={2.5} />Place-toi sur la carte
          </button>
        </div>
      )}
      {picking && (
        <>
          <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 z-[35] -translate-x-1/2 -translate-y-full">
            <MapPinned className="size-10 text-[#FACC15] drop-shadow-[0_0_10px_rgba(250,204,21,.7)]" strokeWidth={2} />
          </div>
          <span aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 z-[34] size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-[#FACC15]/60 bg-[#FACC15]/10" />
          <div data-act="pin-picker" data-sheet-root onPointerDown={(e) => e.stopPropagation()}
            className="absolute inset-x-3 bottom-24 z-40 mx-auto max-w-[24rem] rounded-2xl border border-line bg-night/95 p-3 shadow-2xl backdrop-blur">
            <p className="font-display text-sm font-bold">Place-toi sur la carte</p>
            <p className="mt-0.5 text-xs text-muted">Déplace la carte pour viser ton coin. Ta position est arrondie à environ 200 m et marquée « Position choisie ».</p>
            <div className="mt-2 flex gap-2">
              <button type="button" data-act="pin-cancel" onClick={() => setPicking(false)} className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-bold"><XIcon className="size-4" strokeWidth={2} />Annuler</button>
              <button type="button" data-act="pin-confirm" disabled={pinBusy} onClick={() => void confirmPin()} className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#FACC15] px-3 text-sm font-extrabold text-night disabled:opacity-60"><MapPinned className="size-4 shrink-0" strokeWidth={2.5} /><span>Me placer ici</span></button>
            </div>
          </div>
        </>
      )}
      <MapMeetRadar hidden={!!placeId || !!transitStop || layersOpen} />
      {meetOn && !meetFollow && !placeId && !transitStop && !layersOpen && (
        <button type="button" data-act="meet-fit" onPointerDown={(e) => e.stopPropagation()} onClick={() => useMeetLive.setState({ follow: true })}
          className="absolute top-[92px] left-1/2 z-30 flex max-w-[calc(100%-8.5rem)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-night/90 px-3 py-1.5 text-xs font-bold shadow-xl backdrop-blur">
          <MeetFit className="size-4 shrink-0" strokeWidth={2} /><span className="whitespace-nowrap">Nous deux à l'écran</span>
        </button>
      )}
      {layersOpen && (
        <button type="button" aria-label="Fermer les calques" className="absolute inset-0 z-[34] cursor-default bg-transparent" onClick={() => setLayersOpen(false)} />
      )}
      <div className={`absolute top-16 start-3 ${layersOpen ? "z-[35]" : "z-30"}`}>
        <button
          type="button"
          data-act="layers" aria-label="Calques de la carte"
          aria-expanded={layersOpen}
          className="flex size-11 items-center justify-center rounded-full bg-night/90 text-ink"
          onClick={() => setLayersOpen((v) => !v)}
        >
          <Layers className="size-5" />
        </button>
        {layersTip && !layersOpen && !finding && (
          <div data-act="layers-tip" className="absolute start-14 top-1 z-30" onPointerDown={(e) => e.stopPropagation()}>
            <TipBubble arrow="left" onClose={dismissLayersTip} testId="layers-tip">
              <span className="block">{t("Les gens chauds près de toi.")}</span>
              <span className="mt-0.5 block text-[11px] font-normal leading-snug text-muted">
                {t("Utilise les")}{" "}
                <button type="button" className="font-bold text-signal underline" onClick={() => { setLayersOpen(true); dismissLayersTip(); }}>{t("calques")}</button>{" "}
                {t("pour discuter dans les lieux du quartier.")}
              </span>
            </TipBubble>
          </div>
        )}
        {layersOpen && (
          <div data-sheet-root className="mt-2 w-64 rounded-2xl border border-line bg-night/95 p-2 text-sm shadow-xl">
            <p className="px-2 pt-1 text-[11px] font-bold tracking-wider text-muted uppercase">{t("Lieux à découvrir")}</p>
            <LayerRow k="partners" on={layers.partners} set={setLayer} />
            <VenueLegend />
            <p className="px-2 pt-2 text-[11px] font-bold tracking-wider text-muted uppercase">Lieux publics</p>
            {(["station", "metro", "bus", "airport", "beach", "nature", "public", "toilets", "ads"] as const).map((k) => <LayerRow key={k} k={k} on={layers[k]} set={setLayer} />)}
            <button
              type="button"
              className="flex h-10 w-full items-center rounded-xl px-2 text-start hover:bg-surface"
              onClick={() => {
                setLayersOpen(false);
                setProposing(true);
              }}
            >
              + Proposer un lieu ici
            </button>
          </div>
        )}
      </div>
      <div className="absolute top-[7.25rem] start-3 z-30">
        <FilterButton onClick={() => setFiltersOpen(true)} />
      </div>
      {filtersOpen && <FilterSheet onClose={() => setFiltersOpen(false)} />}
      {places.length > 0 && (
        <p className="pointer-events-none absolute bottom-1 start-2 z-30 text-[10px] text-white/70">© OpenStreetMap contributors</p>
      )}
      {transitStop && (
        <Safe key={transitStop.ref} onError={() => setTransitStop(null)}>
          <TransitSheet stop={transitStop} onClose={() => setTransitStop(null)} />
        </Safe>
      )}
      {placeId && (
        <Safe key={placeId} onError={() => setPlaceId(null)}>
          <PlaceSheet id={placeId} onClose={() => setPlaceId(null)} />
        </Safe>
      )}
      {proposing && (
        <Safe onError={() => setProposing(false)}>
          <ProposePlaceSheet at={{ lat: view.lat, lng: view.lng }} onClose={() => setProposing(false)} />
        </Safe>
      )}
      {proposing && (
        <span className="pointer-events-none absolute top-1/2 left-1/2 z-30 -translate-x-1/2 -translate-y-1/2 text-3xl">⌖</span>
      )}
      {!pending && !proposing && !picking && <PetitMotSheets />}
      <div className={"absolute end-3 z-30 flex flex-col gap-2 " + (placing ? "bottom-36" : "bottom-6")}>
        {!pending && !proposing && !picking && <PetitMotButton />}
        <MapGiftButton />
        <button type="button" className="size-11 rounded-full bg-night/90 text-lg text-ink" aria-label="Zoom avant" onClick={() => animateTo(viewRef.current.zoom + 1)}>
          +
        </button>
        <button type="button" className="size-11 rounded-full bg-night/90 text-lg text-ink" aria-label="Zoom arrière" onClick={() => animateTo(viewRef.current.zoom - 1)}>
          −
        </button>
      </div>
      {meBoosted && (
        <a href="/boost" className="absolute top-[7.25rem] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FA6F6C] to-[#fbbf24] px-3 py-1 text-xs font-extrabold text-night shadow-[0_0_16px_rgba(251,191,36,.55)]">
          <Rocket className="size-3.5" strokeWidth={2.5} aria-hidden /> {`Boosté · ${boostLabel}${visible ? "" : " · caché"}`}
        </a>
      )}
      {!pending && !meBoosted && <BoostNudge />}
      {pending && (
        <div className="absolute inset-x-3 bottom-24 z-30 flex items-center gap-2 rounded-full bg-spot px-4 py-2 text-sm text-night">
          <span className="min-w-0 flex-1 truncate">Tape la carte pour poser « {pending.title} »</span>
          <button type="button" className="font-bold" onClick={cancelSpot}>
            Annuler
          </button>
        </div>
      )}
    </div>
  );
}

export function PinFace({ id, pseudo }: { id: string; pseudo: string }) {
  const photo = usePhoto(id);
  if (photo) return <img src={photo} alt="" draggable={false} className="pointer-events-none size-full object-cover" />;
  return (
    <span className="flex size-full items-center justify-center font-display text-sm font-bold">
      {pseudo.slice(0, 1).toUpperCase()}
    </span>
  );
}

function LiveBadge() {
  const n = useLiveCount();
  return n > 0 ? (
    <span className="absolute -top-1.5 -end-1.5 flex items-center gap-0.5 rounded-full bg-night px-1.5 py-0.5 text-[10px] font-bold text-white">
      <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" /><span className="relative inline-flex size-1.5 rounded-full bg-red-500" /></span>
      {n}
    </span>
  ) : (
    <span className="absolute -top-1 -end-1 rounded-full bg-night px-1 text-[8px] font-bold text-[#FA6F6C]/70">LIVE</span>
  );
}

/** Calque « Annonces » : épingles approximatives (~400 m) des annonces en ligne dans la zone visible. */
function useAdPins(on: boolean, box: { s: number; w: number; n: number; e: number }) {
  const [pins, setPins] = useState<AdPin[]>([]);
  const key = on ? [box.s, box.w, box.n, box.e].map((v) => v.toFixed(2)).join(",") : "";
  useEffect(() => {
    if (!key) { setPins([]); return; }
    const [s, w, n, e] = key.split(",").map(Number);
    const t = window.setTimeout(() => { void adPins({ s, w, n, e }).then(setPins).catch(() => setPins([])); }, 500);
    return () => window.clearTimeout(t);
  }, [key]);
  return pins;
}
