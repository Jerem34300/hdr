import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BellRing, Clock, MailOpen } from "lucide-react";
import { tf, t, useLang } from "@/lib/hdar/i18n";
import { dismissPushAsk, enablePush, pushActive, pushSupported } from "@/lib/hdar/push";

/** « Laisser un mot » : écrire à quelqu'un qui n'est pas en ligne. Le message l'attend (conversations gardées 30 jours). */

/** En haut d'une conversation (ou d'un profil) avec quelqu'un qui n'est pas en ligne. */
export function OfflineBanner({ name, className = "" }: { name: string; className?: string }) {
  useLang((s) => s.lang + ":" + s.ready);
  return (
    <div data-testid="offline-banner" className={"mx-auto mb-3 flex max-w-sm items-start gap-3 rounded-2xl border border-line bg-surface/80 px-4 py-3 text-start text-sm " + className}>
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-white/5 text-muted ring-1 ring-white/10">
        <Clock className="size-4" aria-hidden />
      </span>
      <p className="min-w-0 text-muted">
        <b className="block font-display text-ink">{tf("{n} n'est pas en ligne", name)}</b>
        <span>{t("Laisse un mot : il l'attendra jusqu'à sa prochaine visite.")}</span>
      </p>
    </div>
  );
}

/** Juste après l'envoi d'un mot à quelqu'un d'hors ligne : confirmer, puis proposer (jamais imposer) d'être prévenu. */
export function NoteSentCard({ name }: { name: string }) {
  useLang((s) => s.lang + ":" + s.ready);
  const [state, setState] = useState<"ask" | "on" | "off">("off");
  useEffect(() => {
    void pushActive().then((on) => setState(on ? "on" : pushSupported() && Notification.permission === "default" ? "ask" : "off"));
  }, []);
  return (
    <div data-testid="note-sent" className="mx-auto mt-3 max-w-sm rounded-2xl border border-[#A1E3C3]/35 bg-[#A1E3C3]/10 px-4 py-3 text-sm">
      <p className="flex items-center gap-2 font-display font-bold text-[#A1E3C3]">
        <MailOpen className="size-4 shrink-0" aria-hidden />
        <span>{t("Mot laissé")}</span>
      </p>
      <p className="mt-1 text-muted">{tf("{n} le verra à sa prochaine visite.", name)}</p>
      {state === "ask" && (
        <div className="mt-3 border-t border-white/10 pt-3">
          <p className="font-bold text-ink">{tf("Être prévenu quand {n} répond ?", name)}</p>
          <p className="mt-0.5 text-xs text-muted">{t("Une alerte neutre, sans pseudo ni contenu. Tu peux la couper à tout moment.")}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="h-10 flex-1 rounded-full bg-signal text-sm font-bold text-night"
              onClick={() =>
                void enablePush()
                  .then((ok) => { setState(ok ? "on" : "off"); toast(ok ? t("Alertes activées") : t("Alertes refusées")); })
                  .catch(() => setState("off"))
              }
            >
              {t("Me prévenir")}
            </button>
            <button type="button" className="h-10 flex-1 rounded-full border border-line text-sm" onClick={() => { dismissPushAsk(); setState("off"); }}>
              {t("Pas maintenant")}
            </button>
          </div>
        </div>
      )}
      {state === "on" && (
        <p className="mt-2 flex items-center gap-2 text-xs text-[#A1E3C3]"><BellRing className="size-3.5" aria-hidden /><span>{t("Tu seras prévenu de sa réponse.")}</span></p>
      )}
    </div>
  );
}
