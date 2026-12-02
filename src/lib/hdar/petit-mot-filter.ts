/**
 * « Petit mot » : règles partagées avec la base (supabase/hdar_v151_petit_mot.sql).
 * Le serveur refuse de toute façon ; ici on prévient tout de suite, avant l'envoi.
 */
export const PETIT_MOT_MAX = 80;
export const PETIT_MOT_DAYS = 30;
/** Rayon max autour de soi (ou du pin manuel) pour l'emplacement du mot ; même valeur que hdar.petit_mot_max_m(). */
export const PETIT_MOT_MAX_M = 10_000;

export type Geo = { lat: number; lng: number };

function hav(a: Geo, b: Geo) {
  const R = 6_371_000;
  const p1 = (a.lat * Math.PI) / 180, p2 = (b.lat * Math.PI) / 180;
  const dphi = ((b.lat - a.lat) * Math.PI) / 180, dl = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Vrai si l'emplacement du mot est dans le rayon autorisé autour de soi. */
export function petitMotWithin(here: Geo, at: Geo, maxM = PETIT_MOT_MAX_M) {
  return hav(here, at) <= maxM + 1;
}

/** Ramène l'emplacement sur le bord du rayon s'il dépasse (approximation valable à 10 km). */
export function clampPetitMotAt(here: Geo, at: Geo, maxM = PETIT_MOT_MAX_M): Geo {
  const d = hav(here, at);
  if (d <= maxM || d === 0) return at;
  const t = maxM / d;
  return { lat: here.lat + (at.lat - here.lat) * t, lng: here.lng + (at.lng - here.lng) * t };
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const LINKS = /(https?:\/\/|www\.|\.(com|fr|net|org|io|me|ly)\b|@[a-z0-9-]+\.|t\.me\/|snap|onlyfans|telegram|whatsapp)/;
const WORDS = new RegExp(
  "(^|[^a-z0-9])(" +
    [
      "bite", "bites", "chatte", "pute", "putes", "salope", "salopes", "encul\\w*", "baise\\w*", "suce\\w*", "sucer", "niqu\\w*", "branl\\w*", "sodom\\w*",
      "cul", "couilles?", "pd", "pede", "pedes", "tapette", "connard", "connasse", "negre", "bougnoul\\w*", "bicot", "youpin",
      "fuck\\w*", "cock", "dick", "pussy", "cum", "blowjob", "slut", "whore", "faggot", "nigg\\w*", "cunt",
      "puta", "putas", "polla", "cono", "mamada", "follar", "maricon",
      "schwanz", "fotze", "ficken", "nutte", "schwuchtel",
      "cazzo", "figa", "scopare", "troia", "pompino", "frocio",
      "caralho", "buceta", "foder", "viado",
      "escort", "tarif", "tarifs", "nudes?",
    ].join("|") +
    ")(?![a-z0-9])",
);

/** Vrai si le texte peut être publié (ni mot cru, ni insulte, ni lien, email ou téléphone). */
export function petitMotOk(body: string): boolean {
  const t = fold(body);
  if (LINKS.test(t)) return false;
  if (/[0-9]{8,}/.test(t.replace(/[^0-9]/g, ""))) return false;
  return !WORDS.test(t);
}

/** Texte nettoyé (espaces) et coupé à 80 caractères. */
export function petitMotClean(body: string): string {
  return body.replace(/\s+/g, " ").trimStart().slice(0, PETIT_MOT_MAX);
}

/** « posté il y a … » : minutes depuis la pose -> libellé source français (traduit par i18n). */
export function postedLabel(mins: number): string {
  const m = Math.max(0, Math.floor(mins));
  if (m < 1) return "posté à l'instant";
  if (m < 60) return `posté il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `posté il y a ${h} h`;
  return `posté il y a ${Math.floor(h / 24)} j`;
}

/** Jours restants avant la fin (jamais plus de 30). */
export function daysLeft(expiresAt: number, now: number): number {
  return Math.max(0, Math.min(PETIT_MOT_DAYS, Math.ceil((expiresAt - now) / 86_400_000)));
}
