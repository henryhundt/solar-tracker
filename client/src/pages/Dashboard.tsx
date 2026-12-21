import { useEffect, useRef } from "react";
import { Link, useSearch } from "wouter";
import { format, formatDistanceToNow, parseISO, startOfDay, subDays } from "date-fns";
import { ChevronRight, CircleCheck, RefreshCw, Sun } from "lucide-react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { ProductionTrendChart } from "@/components/dashboard/ProductionTrendChart";
import { SiteExplorer } from "@/components/dashboard/SiteExplorer";
import { SiteStatus } from "@/components/dashboard/SiteStatus";
import { useDashboardSummary } from "@/hooks/use-dashboard-summary";
import { useScrapeSite, useSites, useSyncAllSites } from "@/hooks/use-sites";
import { orderSites, productionSummary, sitePath, windowDays } from "@/lib/portfolio";
import { formatScraperLabel } from "@/lib/site-display";
import { cn } from "@/lib/utils";

const columns = "grid items-center gap-x-2 gap-y-1 px-3 sm:px-5 grid-cols-[minmax(0,1fr)_auto_1rem] md:grid-cols-[1.6fr_1.2fr_1fr_1fr_1rem]";

function SiteList({ ordered, now, summary, all }: {
  ordered: ReturnType<typeof orderSites>;
  now: Date;
  summary: ReturnType<typeof productionSummary>;
  all: boolean;
}) {
  const list = all ? ordered.all : ordered.review;
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm" aria-label="Site health">
      <nav aria-label="Site lists" className="flex gap-5 border-b px-3 text-sm sm:gap-7 sm:px-5 sm:text-base">
        {[false,true].map(showAll => (
          <Link key={String(showAll)} href={showAll ? "/?view=all" : "/"} replace
            aria-current={all === showAll ? "page" : undefined}
            className={cn("flex min-h-12 items-center gap-2 border-b-2 font-semibold sm:min-h-14",
              all === showAll ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {showAll ? "All sites" : "Needs review"}
            <span className={cn("rounded-md px-1.5 py-0.5 text-xs", all === showAll ? "bg-primary/10" : "bg-muted")}>
              {showAll ? ordered.all.length : ordered.review.length}
            </span>
          </Link>
        ))}
      </nav>
      {!list.length ? (
        <div className="flex items-center justify-center gap-2 py-7 text-sm">
          <CircleCheck className="size-5 text-emerald-700" /> No sites need review
        </div>
      ) : (
        <div className={cn(columns, "hidden bg-background py-2 text-xs font-medium text-muted-foreground md:grid")}>
          <span>Site</span><span>Status</span><span>Last sync</span><span className="text-right">Last production day</span>
        </div>
      )}
      {list.map(site => {
        const last = summary.latest.get(site.id);
        const day = last?.date ?? site.health?.lastProductionDay;
        return (
          <Link key={site.id} id={"portfolio-site-" + site.id} data-testid={"site-card-" + site.id} href={sitePath(site.id, all)}
            className={cn(columns, "group scroll-mt-24 border-t py-3 text-sm hover:bg-primary/5 focus-visible:outline-offset-[-3px]")}>
            <div className="min-w-0">
              <p className="break-words font-semibold group-hover:text-primary sm:text-base">{site.name}</p>
              <p className="hidden text-xs text-muted-foreground md:block">{formatScraperLabel(site.scraperType)}</p>
            </div>
            <div className="max-w-[36vw] justify-self-end md:justify-self-start"><SiteStatus site={site} now={now} /></div>
            <span className="text-xs text-muted-foreground sm:text-sm">
              {site.lastSyncedAt ? <>
                <span className="md:hidden">Last sync </span>
                <time dateTime={new Date(site.lastSyncedAt).toISOString()} title={new Date(site.lastSyncedAt).toLocaleString()}>
                  {formatDistanceToNow(new Date(site.lastSyncedAt), {addSuffix:true})}
                </time>
              </> : "Never synced"}
            </span>
            <div className="text-right text-xs tabular-nums md:text-sm">
              {last && <span className="font-medium">{(last.energyWh / 1000).toLocaleString("en-US", {maximumFractionDigits:2})} kWh</span>}
              {day ? <span className="text-xs text-muted-foreground md:block">
                {last && <span className="md:hidden"> · </span>}
                {format(parseISO(day), last ? "MMM d" : "MMM d, yyyy")}
              </span> : "—"}
            </div>
            <ChevronRight className="col-start-3 row-span-2 row-start-1 size-4 text-muted-foreground md:col-start-5 md:row-span-1" />
          </Link>
        );
      })}
    </section>
  );
}

export default function Dashboard() {
  const params = new URLSearchParams(useSearch());
  const all = params.get("view") === "all";
  const id = params.get("site");
  const siteQuery = useSites();
  const sites = siteQuery.data ?? [];
  const selected = sites.find(site => String(site.id) === id);
  const syncing = sites.some(site => site.status === "scraping");
  const now = new Date();
  // Include a margin for sites on the other side of midnight from the browser.
  const from = startOfDay(subDays(now, 2 * windowDays + 1)).toISOString();
  const readings = useDashboardSummary({from}, {refetchWhileSyncing: syncing});
  const syncAll = useSyncAllSites();
  const syncOne = useScrapeSite();
  const wasSyncing = useRef(false);
  const locked = useRef(false);
  const previousSite = useRef(id);
  const pending = syncAll.isPending || syncOne.isPending;
  const refetch = readings.refetch;

  useEffect(() => {
    if (wasSyncing.current && !syncing) void refetch();
    wasSyncing.current = syncing;
  }, [syncing, refetch]);

  useEffect(() => {
    const lastId = previousSite.current;
    previousSite.current = id;
    if (lastId === id) return;
    const row = !id && lastId ? document.getElementById("portfolio-site-" + lastId) : null;
    if (row) {
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest"});
    } else {
      window.scrollTo(0, 0);
    }
  }, [id]);

  const inverterSite = params.get("section") === "inverters" ? selected?.id : undefined;
  useEffect(() => {
    if (!inverterSite || readings.isLoading) return;
    const heading = document.getElementById("inverters");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView();
  }, [inverterSite, readings.isLoading]);

  if (siteQuery.isLoading) return <Layout><p role="status">Loading sites…</p></Layout>;
  if (siteQuery.isError && !sites.length) return (
    <Layout><Button variant="outline" onClick={() => siteQuery.refetch()}>Unable to load sites. Retry</Button></Layout>
  );
  if (!sites.length) return (
    <Layout>
      <section className="grid justify-items-center gap-4 rounded-xl border bg-card px-5 py-16 text-center">
        <Sun className="size-8 text-primary" />
        <h1 className="font-sans text-2xl tracking-tight">No active sites</h1>
        <p>Add a solar portal or restore an archived site to monitor production.</p>
        <Button asChild><Link href="/sites">Manage sites</Link></Button>
      </section>
    </Layout>
  );

  const ordered = orderSites(sites, now);
  const summary = productionSummary(selected ? [selected] : sites, readings.data?.dailyEnergy ?? [], now);
  const latest = Math.max(...sites.map(s => s.lastSyncedAt ? +new Date(s.lastSyncedAt) : 0));
  const busy = selected ? selected.status === "scraping" : syncing;
  const syncButton = (
    <Button className="min-h-11 rounded-lg px-3 sm:min-h-10 sm:px-4"
      data-testid={selected ? "button-sync-site-" + selected.id : "button-sync-all-sites"}
      disabled={pending || busy}
      onClick={() => {
        if (pending || busy || locked.current) return;
        locked.current = true;
        const onSettled = () => { locked.current = false; };
        if (selected) syncOne.mutate(selected.id, { onSettled });
        else syncAll.mutate(undefined, { onSettled });
      }}>
      <RefreshCw className={cn(busy && "animate-spin")} />
      {busy ? "Syncing…" : !selected ? "Sync all" : selected.status === "error" ? "Retry sync" : "Sync site"}
    </Button>
  );
  const production = readings.isLoading ? <p role="status">Loading production…</p> : readings.isError ? (
    <Button variant="outline" onClick={() => readings.refetch()}>Unable to load production. Retry</Button>
  ) : <ProductionTrendChart data={summary} siteId={selected?.id} />;
  return (
    <Layout>
      {siteQuery.isError && <p role="alert" className="mb-4 text-amber-900">Unable to refresh site status. Showing the last available data.</p>}
      {selected ? (
        <SiteExplorer site={selected} sites={ordered.all} all={all}
          reviewCount={ordered.review.length} syncButton={syncButton}>
          {production}
        </SiteExplorer>
      ) : (
        <div className="space-y-5">
          {id && <p role="alert">This site is no longer available. Showing the portfolio.</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-sans text-2xl font-bold tracking-tight sm:text-3xl">Portfolio</h1>
              <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                {sites.length} active {sites.length === 1 ? "site" : "sites"}
                {!!latest && <span className="hidden min-[430px]:inline"> · Latest sync {formatDistanceToNow(latest, {addSuffix:true})}</span>}
              </p>
            </div>
            {syncButton}
          </div>
          <SiteList ordered={ordered} summary={summary} now={now} all={all} />
          {production}
        </div>
      )}
    </Layout>
  );
}
