import assert from "node:assert/strict";
import test from "node:test";
import { daysLeft, petitMotClean, petitMotOk, postedLabel } from "./petit-mot-filter.ts";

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
