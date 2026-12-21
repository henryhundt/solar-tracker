import { useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, ExternalLink, Search } from "lucide-react";
import { Link, useLocation } from "wouter";
import type { PublicSite } from "@shared/schema";
import { formatDistanceToNow } from "date-fns";
import { InverterReadings } from "@/components/InverterPanel";
import { SiteStatus } from "./SiteStatus";
import { productionAlert, getSyncHealth } from "@/lib/site-health";
import { formatScraperLabel, isUsableUrl } from "@/lib/site-display";
import { sitePath } from "@/lib/portfolio";
import { cn } from "@/lib/utils";

interface Props {
  site: PublicSite;
  sites: PublicSite[];
  reviewCount: number;
  all: boolean;
  syncButton: ReactNode;
  children: ReactNode;
}

export function SiteExplorer({ site, sites, reviewCount, all, syncButton, children }: Props) {
  const [term, setTerm] = useState("");
  const [, navigate] = useLocation();
  const matches = sites.filter(s => s.name.toLowerCase().includes(term.toLowerCase().trim()));
  const alert = productionAlert(site.health);
  const sync = getSyncHealth(site.lastSyncedAt);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={all ? "/?view=all" : "/"} className="flex min-h-10 items-center gap-2 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" /> Back to portfolio
        </Link>
        <label className="relative flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary focus-within:ring-2 focus-within:ring-ring md:hidden">
          Switch site
          <select aria-label="Switch site" className="absolute inset-0 h-full w-full text-base opacity-0"
            value={site.id} onChange={e => navigate(sitePath(Number(e.target.value), all))}>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(220px,26%)_minmax(0,1fr)]">
        <aside className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] flex-col overflow-hidden rounded-xl border bg-card shadow-sm md:flex">
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-sans text-lg tracking-tight">Sites</h2>
              <span className="text-xs text-muted-foreground">{reviewCount} {reviewCount === 1 ? "needs" : "need"} review</span>
            </div>
            <label className="flex items-center gap-2 rounded-lg border bg-background px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
              <Search className="size-4 shrink-0" />
              <input type="search" aria-label="Filter sites" placeholder="Search sites" value={term}
                className="h-9 w-full min-w-0 bg-transparent text-sm text-foreground outline-none"
                onChange={e => setTerm(e.target.value)} />
            </label>
          </div>
          <nav aria-label="Sites" className="overflow-y-auto">
            {!matches.length && <p className="p-4 text-sm text-muted-foreground">No matching sites</p>}
            {matches.map(s => (
              <Link key={s.id} href={sitePath(s.id, all)} aria-current={site.id === s.id ? "page" : undefined}
                className={cn("flex items-center justify-between gap-2 border-t py-3 pl-4 pr-2 text-sm hover:bg-primary/5 focus-visible:outline-offset-[-3px]",
                  site.id === s.id && "bg-primary/10 shadow-[inset_3px_0_hsl(var(--primary))]")}>
                <div className="min-w-0">
                  <p className="mb-1 break-words font-semibold">{s.name}</p>
                  <SiteStatus site={s} plain />
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            ))}
          </nav>
        </aside>
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h1 className="break-words font-sans text-2xl font-bold tracking-tight">{site.name}</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatScraperLabel(site.scraperType)} · {site.lastSyncedAt
                    ? "Last sync " + formatDistanceToNow(new Date(site.lastSyncedAt), {addSuffix:true}) : "Never synced"}
                </p>
              </div>
              {syncButton}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
              <SiteStatus site={site} />
              {isUsableUrl(site.url) && (
                <a className="ml-auto flex min-h-9 items-center gap-2 font-medium text-primary hover:underline"
                  data-testid={"link-portal-" + site.id} href={site.url} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" /> Open portal
                </a>
              )}
            </div>
            <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
              {site.status === "error" && site.lastError && <p className="mt-2 text-rose-800">{site.lastError}</p>}
              {sync === "stale" && <p className="mt-2 text-amber-900">Last successful sync was over 36 hours ago.</p>}
              {alert && site.health && <p className="mt-2 text-amber-900">
                {site.health.lastReadingDay
                  ? "Latest reading " + site.health.lastReadingDay + " · Last generation " + (site.health.lastProductionDay ?? "unknown")
                  : "No production readings on file."}
              </p>}
            </div>
          </section>
          {children}
          <section className="rounded-xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 id="inverters" tabIndex={-1} className="scroll-mt-28 font-sans text-lg tracking-tight">Inverters</h2>
            <InverterReadings key={site.id} site={site} />
          </section>
        </div>
      </div>
    </div>
  );
}
