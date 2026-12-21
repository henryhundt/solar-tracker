import { useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { LogOut, Search, UserRound } from "lucide-react";
import { useAuthSession, useLogout } from "@/hooks/use-auth";
import { useSites } from "@/hooks/use-sites";
import { HoffmanMark } from "@/components/HoffmanMark";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SiteStatus } from "@/components/dashboard/SiteStatus";
import { sitePath } from "@/lib/portfolio";
import { cn } from "@/lib/utils";

function SiteSearch() {
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  const all = new URLSearchParams(useSearch()).get("view") === "all";
  const { data: sites, isLoading, isError } = useSites();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="flex h-10 items-center gap-2 rounded-lg border border-white/15 bg-white/[.08] px-3 text-sm text-white/85 hover:bg-white/15 sm:w-48 lg:w-64" aria-label="Search sites">
        <Search className="size-4" /><span className="hidden min-[370px]:inline">Search sites</span>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="w-[94vw] overflow-hidden rounded-xl bg-card p-0 sm:rounded-xl">
        <DialogTitle className="sr-only">Search sites</DialogTitle>
        <Command label="Find a site">
          <CommandInput placeholder="Search sites" className="h-12 pr-8 text-base" />
          <CommandList className="p-2">
            <CommandEmpty>{isLoading ? "Loading sites…" : isError ? "Unable to load sites" : "No matching sites"}</CommandEmpty>
            {sites?.map(site => (
              <CommandItem key={site.id} value={site.name + " " + site.id}
                className="cursor-pointer justify-between gap-3 data-[selected=true]:bg-primary/10"
                onSelect={() => {
                  setOpen(false);
                  navigate(sitePath(site.id, all));
                }}>
                <span className="min-w-0 break-words">{site.name}</span>
                <SiteStatus site={site} />
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function Layout({ children, search }: { children: ReactNode; search?: ReactNode }) {
  const [location] = useLocation();
  const { data: session } = useAuthSession();
  const logout = useLogout();
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 bg-[#101f2b] text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 px-4 pt-2 sm:gap-x-6 sm:px-8 md:h-16 md:pt-0 lg:gap-x-10">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-md bg-white"><HoffmanMark className="size-[22px] gap-0.5" /></span>
            <span className="text-lg font-semibold leading-5 tracking-tight">
              <span className="block text-[10px] font-medium uppercase leading-4 tracking-[.16em] text-slate-300">Hoffman PDC</span>
              Solar Track
            </span>
          </Link>
          <nav aria-label="Main" className="order-last flex h-11 w-full gap-6 text-sm font-medium md:order-none md:h-full md:w-auto">
            {[["/", "Portfolio"], ["/sites", "Manage sites"]].map(([href, name]) => (
              <Link key={href} href={href} aria-current={location === href ? "page" : undefined}
                className={cn("flex items-center border-b-[3px] pt-[3px]", location === href
                  ? "border-[#b7dd79] text-[#c6ea91]" : "border-transparent text-slate-300 hover:text-white")}>
                {name}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-4">
            {search ?? <SiteSearch />}
            {session?.authEnabled && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="Account" className="grid size-10 place-items-center rounded-full bg-white/15 text-sm font-semibold hover:bg-white/25">
                  {session.username?.slice(0,2).toUpperCase() || <UserRound className="size-4" />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel className="max-w-56 truncate">{session.username}</DropdownMenuLabel>
                  <DropdownMenuItem data-testid="button-logout" disabled={logout.isPending} onSelect={() => logout.mutate()}>
                    <LogOut className="mr-2 size-4" />Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-8 sm:py-7">{children}</main>
    </div>
  );
}
