/** « Petit mot » : une phrase par personne sur la carte, visible même hors ligne (supabase/hdar_v151_petit_mot.sql). */
import { create } from "zustand";
import { useCountry } from "./country";
import { rpcCall } from "./live";
import { devOverride, isRiskCountry, locatedInRiskCountry } from "./safe-countries";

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

/** Poser ou modifier (la modification garde la date de départ, la fin et la position). */
export async function petitMotSave(body: string, at: { lat: number; lng: number }) {
  const s = useCountry.getState();
  const r = await rpcCall<MyPetitMot>("hdar_petit_mot_save", {
    p_body: body, p_lat: at.lat, p_lng: at.lng, p_cc: s.auto ?? s.cdn ?? null, p_risk: riskHere(),
  });
  usePetitMot.setState({ mine: r, v: Date.now() });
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

/** État partagé : mon petit mot, la feuille ouverte, et un compteur pour rafraîchir le calque. */
export const usePetitMot = create<{
  mine: MyPetitMot | null;
  loaded: boolean;
  sheet: null | "pose" | "mine";
  open: PetitMot | null;
  v: number;
}>(() => ({ mine: null, loaded: false, sheet: null, open: null, v: 0 }));

export async function loadMine() {
  const mine = await petitMotMine().catch(() => null);
  usePetitMot.setState({ mine, loaded: true });
  return mine;
}
