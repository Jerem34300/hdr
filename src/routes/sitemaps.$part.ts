import { createFileRoute } from "@tanstack/react-router";

/** Dernière modification réelle du contenu SEO, par famille de pages (avant : 2026-10-15 figé partout). */
const FR_FOOTER_UPDATED = "2026-12-12"; // lien « Petites annonces » ajouté au pied de page SEO français
const ADS_PAGES_UPDATED = "2026-12-12"; // petites annonces par ville rouvertes à l'indexation + maillage
const COQUIN_TITLES_UPDATED = "2026-12-12"; // titres Live coquin Saint-Denis (93) / (974) distingués
function lastmodFor(p: string) {
  if (p === "/petites-annonces" || p.startsWith("/petites-annonces/")) return ADS_PAGES_UPDATED;
  if (/^\/rencontre\/saint-denis-(93|974)\/live-coquin$/.test(p)) return COQUIN_TITLES_UPDATED;
  // Pied de page des pages SEO en français : lien « Petites annonces » ajouté le 12/12.
  return FR_FOOTER_UPDATED;
}

export const Route = createFileRoute("/sitemaps/$part")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const origin = new URL(request.url).origin;
        const { allUrls } = await import("@/lib/hdar/seo-geo/geo.server");
        const { intlNativeUrls } = await import("@/lib/hdar/seo-geo/intl.server");
        const u = allUrls();
        const native = intlNativeUrls(2);
        const m = /^villes-(\d+)\.xml$/.exec(params.part);
        const cm = /^country-([a-z]{2})\.xml$/.exec(params.part);
        let urls: string[];
        if (params.part === "core.xml") urls = ["/", "/faq", "/ambassadeur", "/live-coquin", "/webcam-gay-live", "/alternative-chatroulette", "/alternative-omegle", "/tchat-webcam-aleatoire", "/cam-to-cam", "/fr/sortir-rencontrer-cap-d-agde", ...u.lists, ...u.themes, ...u.annonces];
        else if (params.part === "intl.xml") urls = u.intl; // FR cities translated at /{lang}/city/{slug}
        else if (cm) urls = native[cm[1]] ?? [];
        else if (m) urls = u.cities.slice((+m[1] - 1) * 10000, +m[1] * 10000);
        else urls = [];
        // villes-2..4 ont été soumis avant la réduction : on garde un sitemap vide valide plutôt qu'une 404.
        // intl.xml : vidé (traductions retirées du sitemap) mais déjà soumis, donc sitemap vide valide plutôt qu'une 404.
        if (!urls.length && !(m && +m[1] <= 4) && params.part !== "intl.xml") return new Response("Not found", { status: 404 });
        const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          urls.map((p) => `  <url><loc>${origin}${p}</loc><lastmod>${lastmodFor(p)}</lastmod></url>`).join("\n") + `\n</urlset>\n`;
        return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=86400" } });
      },
    },
  },
});
