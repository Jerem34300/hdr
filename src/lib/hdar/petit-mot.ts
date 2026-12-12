/** « Petit mot » : une phrase par personne sur la carte, visible même hors ligne (supabase/hdar_v151_petit_mot.sql). */
import { create } from "zustand";
import { useCountry } from "./country";
import { rpcCall } from "./live";
import { devOverride, isRiskCountry, locatedInRiskCountry } from "./safe-countries";
import { flyTo } from "./map-focus";
import type { Geo } from "./petit-mot-filter";

export type PetitMot = { id: string; pseudo: string; age: number | null; body: string; lat: number; lng: number; online: boolean; mins: number; mine: boolean };
export type MyPetitMot = { body: string; enabled: boolean; hidden: boolean; created_at: string; expires_at: string; radius: number; lat: number; lng: number };

const missing = (e: unknown) => e instanceof Error && /could not find the function|schema cache/i.test(e.message);

/** Fenêtre de carte -> petits mots (positions déjà floutées côté serveur). Base pas encore migrée : liste vide. */
export async function petitMotsArea(b: { s: number; w: number; n: number; e: number }): Promise<PetitMot[]> {
  try {
    return (await rpcCall<PetitMot[]>("hdar_petit_mots_area", { p_s: b.s, p_w: b.w, p_n: b.n, p_e: b.e })) ?? [];
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

/** Groupe de petits mots (carte dézoomée) : `n` mots dans la case, `n_online` en ligne ; les champs du mot sont ceux du représentant (en ligne d'abord). Pour n = 1, c'est le mot lui-même. */
export type PetitMotGroup = PetitMot & { n: number; n_online: number };

/** Fenêtre de carte large (région, pays, continent) -> groupes par case de `cell` degrés (supabase/hdar_v153_petit_mots_clusters.sql). Base pas encore migrée : aucun groupe. */
export async function petitMotsClusters(b: { s: number; w: number; n: number; e: number }, cell: number): Promise<PetitMotGroup[]> {
  try {
    const r = (await rpcCall<PetitMotGroup[]>("hdar_petit_mots_clusters", { p_s: b.s, p_w: b.w, p_n: b.n, p_e: b.e, p_cell: cell })) ?? [];
    return r.map((g) => ({ ...g, n: Math.max(1, Number(g.n) || 1), n_online: Number(g.n_online) || 0 }));
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export async function petitMotMine(): Promise<MyPetitMot | null> {
  try {
    return (await rpcCall<MyPetitMot | null>("hdar_petit_mot_mine", {})) ?? null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

function riskHere() {
  const s = useCountry.getState();
  return locatedInRiskCountry(s.auto, s.cdn) || isRiskCountry(devOverride());
}

/** Poser ou modifier. Le texte seul ne change ni les dates ni l'emplacement ; un déplacement (p_move) re-floute le nouvel emplacement, sans prolonger les 30 jours. */
export async function petitMotSave(body: string, at: Geo, opts?: { here?: Geo | null; move?: boolean }) {
  const s = useCountry.getState();
  const r = await rpcCall<MyPetitMot>("hdar_petit_mot_save", {
    p_body: body, p_lat: at.lat, p_lng: at.lng, p_cc: s.auto ?? s.cdn ?? null, p_risk: riskHere(),
    p_here_lat: opts?.here?.lat ?? null, p_here_lng: opts?.here?.lng ?? null, p_move: !!opts?.move,
  });
  usePetitMot.setState({ mine: r, draft: null, v: Date.now() });
  return r;
}
export async function petitMotEnable(on: boolean) {
  const r = await rpcCall<MyPetitMot | null>("hdar_petit_mot_enable", { p_on: on });
  usePetitMot.setState({ mine: r, v: Date.now() });
  return r;
}
export async function petitMotRemove() {
  await rpcCall("hdar_petit_mot_remove", {});
  usePetitMot.setState({ mine: null, v: Date.now() });
}
export const petitMotReport = (owner: string, reason: string) => rpcCall("hdar_petit_mot_report", { p_owner: owner, p_reason: reason });

export type PetitMotDraft = Geo & { body: string; moved: boolean };

/** État partagé : mon petit mot, la feuille ouverte, le brouillon d'emplacement, et un compteur pour rafraîchir le calque. */
export const usePetitMot = create<{
  mine: MyPetitMot | null;
  loaded: boolean;
  sheet: null | "pose" | "mine";
  open: PetitMot | null;
  draft: PetitMotDraft | null;
  placing: boolean;
  placeFrom: Geo | null;
  v: number;
}>(() => ({ mine: null, loaded: false, sheet: null, open: null, draft: null, placing: false, placeFrom: null, v: 0 }));

/** Ouvre la pose (nouveau mot ou modification), avec un brouillon d'emplacement. */
export function openPose(here: Geo | null) {
  const mine = usePetitMot.getState().mine;
  const at = mine ? { lat: mine.lat, lng: mine.lng } : here;
  usePetitMot.setState({
    sheet: "pose",
    open: null,
    draft: at ? { ...at, body: mine?.body ?? "", moved: false } : null,
    placing: false,
    placeFrom: null,
  });
}

export function closePetitMotSheet() {
  usePetitMot.setState({ sheet: null, draft: null, placing: false, placeFrom: null });
}

/** Passe en mode « Placer » : petite barre, carte recentrée sur le mot. */
export function startPlacing() {
  const d = usePetitMot.getState().draft;
  usePetitMot.setState({ placing: true, placeFrom: d ? { lat: d.lat, lng: d.lng } : null });
  if (d) flyTo(d.lat, d.lng, 11);
}

export function cancelPlacing() {
  const { placeFrom, draft } = usePetitMot.getState();
  usePetitMot.setState({
    placing: false,
    placeFrom: null,
    draft: draft && placeFrom ? { ...draft, lat: placeFrom.lat, lng: placeFrom.lng } : draft,
  });
}

export function confirmPlacing() {
  usePetitMot.setState({ placing: false, placeFrom: null });
}

/** Déplace le brouillon (déjà ramené dans le rayon par l'appelant). */
export function setPetitMotDraft(at: Geo, moved = true) {
  const d = usePetitMot.getState().draft;
  usePetitMot.setState({ draft: { lat: at.lat, lng: at.lng, body: d?.body ?? "", moved: moved || !!d?.moved } });
}

export function setPetitMotDraftBody(body: string) {
  const d = usePetitMot.getState().draft;
  if (d) usePetitMot.setState({ draft: { ...d, body } });
}

export async function loadMine() {
  const mine = await petitMotMine().catch(() => null);
  usePetitMot.setState({ mine, loaded: true });
  return mine;
}
