import { CircleAlert, CircleCheck, CircleDashed, Clock3, RefreshCw } from "lucide-react";
import type { PublicSite } from "@shared/schema";
import { getSyncHealth, productionAlert } from "@/lib/site-health";
import { cn } from "@/lib/utils";

const states = {
  error: [CircleAlert, "Sync failed", "bg-rose-50 text-rose-800"],
  scraping: [RefreshCw, "Syncing", "bg-sky-50 text-sky-800"],
  stale: [Clock3, "Stale sync", "bg-amber-50 text-amber-900"],
  never: [CircleDashed, "Not synced", "bg-slate-100 text-slate-600"],
  fresh: [CircleCheck, "Synced", "bg-emerald-50 text-emerald-800"],
} as const;

export function SiteStatus({ site, now, plain }: { site: PublicSite; now?: Date; plain?: boolean }) {
  const health = getSyncHealth(site.lastSyncedAt, now);
  const warning = site.status === "idle" && health !== "never" ? productionAlert(site.health) : null;
  const [Icon, label, colors] = states[site.status !== "idle" ? site.status : warning ? "stale" : health];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-md text-left text-xs font-medium leading-4", colors,
      plain ? "bg-transparent" : "px-2 py-1")}>
      <Icon className={cn("size-3.5 shrink-0", site.status === "scraping" && "animate-spin")} />
      <span>{warning ?? label}</span>
    </span>
  );
}
