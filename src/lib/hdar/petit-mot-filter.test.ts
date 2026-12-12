import assert from "node:assert/strict";
import test from "node:test";
import { clampPetitMotAt, clusterPetitMots, daysLeft, petitMotCell, petitMotSnapBox, petitMotClean, petitMotOk, petitMotWithin, postedLabel } from "./petit-mot-filter.ts";

test("petits mots acceptés", () => {
  for (const s of ["Terrasse vers Beaubourg ce soir, qui me rejoint ?", "Souvent au Marais après le boulot", "Couple sympa, partants pour un verre", "Culture et cinéma le dimanche", "Bite-sized tapas ?".replace("Bite-sized", "Petites")]) {
    assert.equal(petitMotOk(s), true, s);
  }
});

test("mots crus, insultes, liens et téléphones refusés", () => {
  for (const s of ["Viens sucer ce soir", "Grosse BITE dispo", "Écris-moi sur www.site.com", "snap : moi123", "Appelle 06 12 34 56 78", "fuck yeah", "Salope", "Pédé", "Escort tarif 100"]) {
    assert.equal(petitMotOk(s), false, s);
  }
});

test("80 caractères au plus", () => {
  assert.equal(petitMotClean("  a  b ".padEnd(200, "x")).length, 80);
});

test("posté il y a …", () => {
  assert.equal(postedLabel(0), "posté à l'instant");
  assert.equal(postedLabel(12), "posté il y a 12 min");
  assert.equal(postedLabel(180), "posté il y a 3 h");
  assert.equal(postedLabel(60 * 50), "posté il y a 2 j");
});

test("30 jours au maximum", () => {
  const now = Date.UTC(2026, 11, 2);
  assert.equal(daysLeft(now + 45 * 86_400_000, now), 30);
  assert.equal(daysLeft(now + 27.2 * 86_400_000, now), 28);
  assert.equal(daysLeft(now - 1, now), 0);
});

test("emplacement : 10 km autour de soi, pas plus loin", () => {
  const here = { lat: 48.86, lng: 2.35 };
  assert.equal(petitMotWithin(here, { lat: 48.90, lng: 2.35 }), true); // ~4,4 km
  assert.equal(petitMotWithin(here, { lat: 49.05, lng: 2.35 }), false); // ~21 km
  const far = { lat: 49.05, lng: 2.35 };
  const c = clampPetitMotAt(here, far);
  assert.equal(petitMotWithin(here, c), true);
  assert.notEqual(c.lat, far.lat);
});

test("dézoom : taille de case stable et fenêtre arrondie", () => {
  assert.equal(petitMotCell(5), 360 / 128);
  assert.equal(petitMotCell(5.4), petitMotCell(5));
  assert.ok(petitMotCell(9.4) < petitMotCell(5));
  const c = petitMotCell(6);
  const a = petitMotSnapBox({ s: 43.01, w: 1.02, n: 49.9, e: 7.8 }, c);
  const b = petitMotSnapBox({ s: 43.2, w: 1.2, n: 49.7, e: 7.6 }, c);
  assert.deepEqual(a, b, "un petit déplacement ne change pas la clé");
  assert.ok(a.s <= 43.01 && a.n >= 49.9 && a.w <= 1.02 && a.e >= 7.8);
  const w = petitMotSnapBox({ s: -100, w: -400, n: 100, e: 400 }, c);
  assert.deepEqual(w, { s: -90, w: -180, n: 90, e: 180 });
});

test("pastilles qui se touchent : un groupe avec compteur, le premier représente", () => {
  const pts = [
    { item: "a", x: 100, y: 100, lat: 48, lng: 2, n: 1, nOnline: 1 },
    { item: "b", x: 110, y: 104, lat: 50, lng: 4, n: 1, nOnline: 0 },
    { item: "c", x: 300, y: 300, lat: 45, lng: 5, n: 4, nOnline: 2 },
    { item: "d", x: 305, y: 296, lat: 45, lng: 5, n: 1, nOnline: 0 },
  ];
  const r = clusterPetitMots(pts, 34);
  assert.equal(r.length, 2);
  assert.equal(r[0].item, "a");
  assert.equal(r[0].n, 2);
  assert.equal(r[0].nOnline, 1);
  assert.equal(r[0].lat, 49);
  assert.equal(r[0].lng, 3);
  assert.equal(r[1].item, "c");
  assert.equal(r[1].n, 5);
  assert.equal(r[1].nOnline, 2);
  assert.equal(pts[0].n, 1, "les entrées ne sont pas modifiées");
});
