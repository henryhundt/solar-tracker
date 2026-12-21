import { lazy, Suspense, useState } from "react";
import { Link } from "wouter";
import { format, formatDistanceToNow } from "date-fns";
import { Archive, ChartColumn, Download, Ellipsis, ExternalLink, Pencil, RefreshCw, RotateCcw, Search, Trash2, Zap } from "lucide-react";
import type { PublicSite } from "@shared/schema";
import { Layout } from "@/components/Layout";
import { SiteStatus } from "@/components/dashboard/SiteStatus";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useArchiveSite, useDeleteSite, useRestoreSite, useScrapeSite, useSites } from "@/hooks/use-sites";
import { orderSites, sitePath } from "@/lib/portfolio";
import { formatScraperLabel, isUsableUrl } from "@/lib/site-display";
import { cn } from "@/lib/utils";

const AddSiteDialog = lazy(() => import("@/components/AddSiteDialog").then(m => ({ default: m.AddSiteDialog })));
const EditSiteDialog = lazy(() => import("@/components/EditSiteDialog").then(m => ({ default: m.EditSiteDialog })));

const confirmations = {
  archive: ["Archive site", "This stops scheduled syncs and removes the site from Portfolio. You can still export its readings or restore it later."],
  restore: ["Restore site", "This returns the site to Portfolio and resumes scheduled syncs."],
  delete: ["Delete permanently", "This permanently deletes the site, all production history and inverter readings. This cannot be undone."],
};
type Action = keyof typeof confirmations;
const filters = ["Active", "Needs review", "Archived"] as const;
type Filter = typeof filters[number];
const columns = "grid items-center gap-x-2 gap-y-1 px-3 sm:px-5 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2fr)_1.4fr_1fr_1.25fr_8.5rem]";

function directory(sites: PublicSite[], term: string, now: Date) {
  const query = term.trim().toLowerCase();
  const matches = sites.filter(site => [site.name, formatScraperLabel(site.scraperType), site.siteIdentifier, site.id]
    .join(" ").toLowerCase().includes(query));
  const { all, review } = orderSites(matches.filter(site => !site.archivedAt), now);
  const archived = matches.filter(site => site.archivedAt)
    .sort((a, b) => +new Date(b.archivedAt!) - +new Date(a.archivedAt!));
  return { Active: all, "Needs review": review, Archived: archived };
}

function SiteActions({ site, edit, confirm, disabled }: {
  site: PublicSite;
  edit: () => void;
  confirm: (action: Action) => void;
  disabled: boolean;
}) {
  const sync = useScrapeSite();
  const busy = disabled || sync.isPending || site.status === "scraping";
  const archived = !!site.archivedAt;
  return (
    <div className="col-start-2 row-span-2 row-start-1 flex items-center justify-end gap-1 md:col-start-5 md:row-span-1">
      <Button variant="outline" className="min-h-11 rounded-lg px-2 md:min-h-9 md:px-3"
        data-testid={(archived ? "button-restore-site-" : "button-edit-site-") + site.id}
        aria-label={(archived ? "Restore " : "Edit ") + site.name}
        onClick={archived ? () => confirm("restore") : edit} disabled={archived && busy}>
        {archived ? <RotateCcw /> : <Pencil />}<span className="hidden min-[390px]:inline">{archived ? "Restore" : "Edit"}</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" aria-label={"More actions for " + site.name}><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52 rounded-lg [&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:gap-2 md:[&_[role=menuitem]]:min-h-9">
          {!archived && <>
            <DropdownMenuItem disabled={busy} onSelect={() => sync.mutate(site.id)}><RefreshCw />Sync now</DropdownMenuItem>
            <DropdownMenuItem asChild><Link href={sitePath(site.id, true)}><ChartColumn />View production</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link href={sitePath(site.id, true) + "&section=inverters"}><Zap />View inverters</Link></DropdownMenuItem>
          </>}
          {isUsableUrl(site.url) && <DropdownMenuItem asChild>
            <a href={site.url} target="_blank" rel="noreferrer"><ExternalLink />Open portal</a>
          </DropdownMenuItem>}
          <DropdownMenuItem asChild><a href={"/api/readings/export?siteId=" + site.id}><Download />Export CSV</a></DropdownMenuItem>
          <DropdownMenuSeparator />
          {archived
            ? <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={busy} onSelect={() => confirm("delete")}><Trash2 />Delete permanently</DropdownMenuItem>
            : <DropdownMenuItem disabled={busy} onSelect={() => confirm("archive")}><Archive />Archive site</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export default function Sites() {
  const { data: sites = [], isLoading, isError, refetch } = useSites({ includeArchived: true });
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState<Filter>("Active");
  const [editing, setEditing] = useState<number>();
  const [confirm, setConfirm] = useState<{ site: PublicSite; action: Action }>();
  const mutations = { archive: useArchiveSite(), restore: useRestoreSite(), delete: useDeleteSite() };
  const pending = Object.values(mutations).some(m => m.isPending);
  const now = new Date();
  const lists = directory(sites, term, now);
  const selected = sites.find(site => site.id === editing);
  const archived = filter === "Archived";

  function search(value: string) {
    setTerm(value);
    const results = directory(sites, value, now);
    if (value.trim() && !results[filter].length) {
      setFilter(filters.find(key => results[key].length) ?? filter);
    }
  }

  async function applyAction() {
    if (!confirm || pending) return;
    const { action, site } = confirm;
    try {
      await mutations[action].mutateAsync(site.id);
      setEditing(undefined);
      if (action === "restore") setFilter("Active");
    } catch {
      // The mutation supplies the error toast. Refresh stale status before retrying.
      void refetch();
    } finally {
      setConfirm(undefined);
    }
  }

  return (
    <Layout search={
      <label className="flex h-10 w-[clamp(5rem,calc(100vw-14.5rem),15rem)] items-center gap-2 rounded-lg border border-white/15 bg-white/[.08] px-2 focus-within:ring-2 focus-within:ring-white sm:w-48 lg:w-64">
        <Search className="hidden size-4 shrink-0 min-[380px]:block" />
        <input type="search" aria-label="Search sites" placeholder="Search sites" autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-white/85 sm:text-sm"
          value={term} onChange={e => search(e.target.value)} />
      </label>
    }>
      <div className="mb-5 flex items-center justify-between gap-2">
        <h1 className="font-sans text-2xl font-bold tracking-tight sm:text-3xl">Manage sites</h1>
        <Suspense fallback={<Button disabled>Add site</Button>}>
          <AddSiteDialog onAdded={() => { setFilter("Active"); setTerm(""); }} />
        </Suspense>
      </div>
      {isError && <Button className="mb-4" variant="outline" onClick={() => refetch()}>Unable to refresh sites. Retry</Button>}
      {isLoading ? <p role="status">Loading sites…</p> : (!isError || sites.length > 0) && (
        <section className="overflow-hidden rounded-xl border bg-card shadow-sm" aria-label="Site directory">
          <div role="group" aria-label="Filter sites" className="flex justify-between gap-1 border-b px-2 text-xs sm:justify-start sm:gap-7 sm:px-5 sm:text-base">
            {filters.map(key => (
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}
                className={cn("flex min-h-12 items-center gap-1 border-b-2 font-semibold sm:min-h-14 sm:gap-2",
                  filter === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {key}<span className={cn("rounded-md px-1 py-0.5 text-xs sm:px-1.5", filter === key ? "bg-primary/10" : "bg-muted")}>{lists[key].length}</span>
              </button>
            ))}
          </div>
          {!lists[filter].length ? (
            <div role="status" className="px-4 py-12 text-center text-sm">
              {term.trim() ? <>No matching sites in {filter}. <button className="font-medium text-primary underline" onClick={() => search("")}>Clear search</button></>
                : archived ? "No archived sites" : filter === "Active" ? "Add a site or restore one from Archived to get started." : "No sites need review"}
            </div>
          ) : (
            <div className={cn(columns, "hidden bg-background py-2 text-xs font-medium text-muted-foreground md:grid")}>
              <span>Site</span><span>{archived ? "Archived on" : "Status"}</span><span>DC capacity</span><span>Last sync</span><span className="sr-only">Actions</span>
            </div>
          )}
          {lists[filter].map(site => (
            <div key={site.id} data-testid={"directory-site-" + site.id} className={cn(columns, "border-t py-3 text-sm hover:bg-primary/5")}>
              <button className="min-w-0 text-left hover:text-primary [overflow-wrap:anywhere]" onClick={() => setEditing(site.id)}>
                <span className="block font-semibold sm:text-base">{site.name}</span>
                <span className="block text-xs text-muted-foreground">{formatScraperLabel(site.scraperType)}</span>
              </button>
              <div>{site.archivedAt ? <span className="text-xs text-muted-foreground sm:text-sm">
                <span className="md:hidden">Archived </span>{format(new Date(site.archivedAt), "MMM d, yyyy")}
              </span> : <SiteStatus site={site} now={now} />}</div>
              <span className="text-xs tabular-nums sm:text-sm">{site.dcCapacityKw != null
                ? <>{site.dcCapacityKw} kW<span className="md:hidden"> DC</span></>
                : <><span className="md:hidden">DC capacity </span>—</>}</span>
              <span className="text-right text-xs text-muted-foreground sm:text-sm md:text-left">
                {site.lastSyncedAt ? <>
                  <span className="md:hidden">Last sync </span>
                  <time dateTime={new Date(site.lastSyncedAt).toISOString()} title={new Date(site.lastSyncedAt).toLocaleString()}>
                    {formatDistanceToNow(new Date(site.lastSyncedAt), { addSuffix: true })}
                  </time>
                </> : "Never synced"}
              </span>
              <SiteActions site={site} edit={() => setEditing(site.id)} confirm={action => setConfirm({ site, action })} disabled={pending} />
            </div>
          ))}
        </section>
      )}
      {selected && <Suspense fallback={<p role="status">Loading site…</p>}>
        <EditSiteDialog key={selected.id} site={selected} onClose={() => setEditing(undefined)}
          onArchive={() => setConfirm({ site: selected, action: "archive" })}
          onRestore={() => setConfirm({ site: selected, action: "restore" })}
          onDelete={() => setConfirm({ site: selected, action: "delete" })} />
      </Suspense>}
      <AlertDialog open={!!confirm} onOpenChange={open => { if (!open && !pending) setConfirm(undefined); }}>
        {confirm && <AlertDialogContent className="w-[94vw] rounded-xl sm:rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-sans text-xl tracking-tight [overflow-wrap:anywhere]">
              {confirmations[confirm.action][0]} · {confirm.site.name}
            </AlertDialogTitle>
            <AlertDialogDescription>{confirmations[confirm.action][1]}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={pending} className={cn(confirm.action === "delete" && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
              onClick={event => { event.preventDefault(); applyAction(); }}>
              {confirmations[confirm.action][0]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>}
      </AlertDialog>
    </Layout>
  );
}
