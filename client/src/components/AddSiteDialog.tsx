import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Check, CircleCheck, Clock3, Gauge, Loader2, PanelsTopLeft, Plus, Sun } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { footerStyle, headerStyle, sheetStyle, US_TIMEZONES } from "./SiteForm";
import { useSites } from "@/hooks/use-sites";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { formatScraperLabel } from "@/lib/site-display";
import { siteKeys, type Account, type Candidate } from "@shared/site-setup";
import { getRecommendedEGaugeRegisterIds, toEGaugeSelectedRegisters, type EGaugeRegisterInspection } from "@shared/egauge";
import { smaSiteIdSchema } from "@shared/sma";

const providers = [
  { name:"SolarEdge", icon:Sun, hint:"API key or portal login", type:"solaredge_api" },
  { name:"AlsoEnergy", icon:Activity, hint:"PowerTrack account", type:"alsoenergy" },
  { name:"SMA Sunny Portal", icon:PanelsTopLeft, hint:"System ID and SMA login", type:"sma_browser" },
  { name:"eGauge", icon:Gauge, hint:"Meter address and solar registers", type:"egauge" },
] as const;
type Provider = typeof providers[number];
const steps = ["Provider", "Connect", "Review"];
const row = "flex w-full items-center gap-3 rounded-lg border p-3 text-left text-sm";
const select = "mt-2 h-11 w-full rounded-lg border bg-background px-3 text-base font-normal sm:text-sm";
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const defaultZone = US_TIMEZONES.some(z => z.value === localZone) ? localZone : "America/Chicago";

export function AddSiteDialog({ onAdded }: { onAdded: () => void }) {
  const [open,setOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  return (
    <Sheet open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <SheetTrigger asChild>
        <Button className="min-h-11 rounded-lg px-3 sm:min-h-10 sm:px-4" data-testid="button-add-site"><Plus />Add site</Button>
      </SheetTrigger>
      <SheetContent className={cn(sheetStyle,busy && "[&>button]:hidden")}>
        {open && <Setup busy={busy} setBusy={setBusy} close={() => setOpen(false)} onAdded={onAdded} />}
      </SheetContent>
    </Sheet>
  );
}

function Setup({busy,setBusy,close,onAdded}: {
  busy:boolean; setBusy:(value:boolean)=>void; close:()=>void; onAdded:()=>void;
}) {
  const queryClient = useQueryClient();
  const {data:sites = [],refetch} = useSites({includeArchived:true});
  const accounts = useQuery<Account[]>({
    queryKey:["/api/setup/accounts"], staleTime:0, retry:false, gcTime:0,
  });
  const [step,setStep] = useState(0);
  const [provider,setProvider] = useState<Provider>();
  const [method,setMethod] = useState("");
  const [username,setUsername] = useState("");
  const [password,setPassword] = useState("");
  const [apiKey,setApiKey] = useState("");
  const [secret,setSecret] = useState("");
  const [advanced,setAdvanced] = useState(false);
  const [address,setAddress] = useState("");
  const [system,setSystem] = useState("");
  const [name,setName] = useState("");
  const [timezone,setTimezone] = useState(defaultZone);
  const [candidates,setCandidates] = useState<Candidate[]>([]);
  const [registers,setRegisters] = useState<EGaugeRegisterInspection[]>([]);
  const [autoRegisters,setAutoRegisters] = useState(false);
  const [picked,setPicked] = useState<string[]>([]);
  const [details,setDetails] = useState<Record<string,Record<string,string>>>({});
  const [error,setError] = useState("");
  const [created,setCreated] = useState<string[]>([]);
  const sma = provider?.type === "sma_browser";
  const meter = provider?.type === "egauge";
  const manual = sma || meter;
  const saved = accounts.data?.find(a => String(a.id) === method);
  const scraperType = saved?.scraperType ?? (method === "browser" ? "solaredge_browser" : provider?.type);
  const api = scraperType === "solaredge_api";
  const savedFor = (p:Provider) => (accounts.data ?? []).filter(a =>
    a.scraperType === p.type || (p.type === "solaredge_api" && a.scraperType === "solaredge_browser"));
  const credentials = saved ? {savedSiteId:saved.id} : advanced ? {credentialKey:secret.trim()}
    : api ? {apiKey:apiKey.trim()} : method === "public" ? {} : {username:username.trim(),password};
  const existing = new Map(sites.flatMap(site => siteKeys(site).map(key => [key,site] as const)));
  function match(candidate:Candidate) {
    const keys = siteKeys({scraperType,siteIdentifier:candidate.siteId,url:address,
      providerConfig:candidate.apiSiteId ? {apiSiteId:String(candidate.apiSiteId)} : undefined});
    return keys.map(key => existing.get(key)).find(Boolean);
  }
  const choices = candidates.filter(c => !match(c));
  const selected = choices.filter(c => manual || picked.includes(c.siteId));
  const advance = (next:number) => {setError(""); setStep(next);};
  function choose(p:Provider) {
    if (provider === p) return;
    setProvider(p);
    setMethod(String(savedFor(p)[0]?.id ?? (p.type === "egauge" ? "public" : "direct")));
    setUsername(""); setPassword(""); setApiKey(""); setSecret(""); setAdvanced(false);
    setName(""); setSystem(""); setAddress(""); setDetails({}); setError("");
  }
  function toggle(id:string) {
    setPicked(old => old.includes(id) ? old.filter(x => x !== id) : [...old,id]);
  }
  async function connect() {
    let list:Candidate[];
    let checked:string[] = [];
    if (manual) {
      if (!name.trim()) throw Error("Enter a site name.");
      if (sma) {
        const id = smaSiteIdSchema.safeParse(system);
        if (!id.success) throw Error(id.error.issues[0].message);
        list = [{siteId:id.data,siteName:name.trim()}];
      } else {
        const res = await apiRequest("POST","/api/egauge/test",{url:address.trim(),...credentials});
        const result = await res.json();
        if (!result.success || !result.registers?.length) throw Error(result.error || "No registers found. Check the meter address.");
        setRegisters(result.registers);
        checked = getRecommendedEGaugeRegisterIds(result.registers).map(String);
        list = [{siteId:address.trim(),siteName:name.trim()}];
      }
    } else {
      const path = scraperType === "alsoenergy" ? "/api/alsoenergy/discover" : "/api/solaredge/discover";
      const res = await apiRequest("POST",path,{scraperType,...credentials});
      const data:{sites:Candidate[]} = await res.json();
      const unique = new Map(data.sites.map(c => [String(c.siteId),{...c,siteId:String(c.siteId)}]));
      list = Array.from(unique.values());
      if (!list.length) throw Error("No sites found. Check the account or try another connection.");
    }
    setCandidates(list);
    setPicked(checked);
    setAutoRegisters(checked.length > 0);
    advance(2);
  }
  async function save() {
    if (!selected.length || (meter && !picked.length)) return;
    const rows = selected.map(c => {
      const extra = details[c.siteId] ?? {};
      return {...c,notes:extra.notes,dcCapacityKw:extra.dc ? Number(extra.dc) : null,acCapacityKw:extra.ac ? Number(extra.ac) : null};
    });
    const res = await apiRequest("POST","/api/setup/import",{
      scraperType, ...credentials, timezone, sites:rows, url:meter ? address.trim() : "",
      registers:meter ? {selectionMode:autoRegisters ? "auto" : "manual",selectedRegisters:toEGaugeSelectedRegisters(registers,picked.map(Number))} : undefined,
    });
    const result = await res.json();
    setCreated(result.created.map((site:{name:string}) => site.name));
    setPassword(""); setUsername(""); setSecret(""); setApiKey("");
    advance(3);
    // The initial refetch can beat the background worker's first claim.
    window.setTimeout(() => void queryClient.invalidateQueries({queryKey:["/api/sites"]}), 3000);
    onAdded();
    for (const key of ["/api/sites","/api/setup/accounts","/api/readings/summary"]) {
      void queryClient.invalidateQueries({queryKey:[key]});
    }
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    if (busy || !provider) return;
    if (!step) {
      return advance(1);
    }
    if (step === 3) return close();
    setBusy(true); setError("");
    try {
      if (step === 1) await connect();
      else await save();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to connect. Try again.");
      if (step === 2) void refetch();
    } finally { setBusy(false); }
  }
  const action = ["Continue",meter ? "Inspect meter" : sma ? "Review site" : "Find sites",
    selected.length > 1 ? "Add "+selected.length+" sites" : "Add site","Done"][step];
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <SheetHeader className={headerStyle}>
        <SheetTitle className="font-sans text-xl tracking-tight">
          {["Add site","Connect "+provider?.name,manual ? "Review site" : "Choose sites",
            created.length+(created.length === 1 ? " site added" : " sites added")][step]}
        </SheetTitle>
        <SheetDescription>{["Which monitoring provider do you use?",manual ? "Set up one site." : "Find sites associated with your account.",
          manual ? provider?.name : provider?.name+" · "+choices.length+" available · "+(candidates.length-choices.length)+" already in Manage sites",
          "First sync queued. Follow progress in Manage sites."][step]}</SheetDescription>
      </SheetHeader>
      {step < 3 && <ol className="flex items-center border-b px-4 pb-4 text-xs sm:px-6">
        {steps.map((label,i) => <li key={label} aria-current={step === i ? "step" : undefined}
          className={cn("flex items-center gap-1",i < 2 && "flex-1 after:mx-2 after:h-0.5 after:flex-1 after:bg-border",
            i < step && "after:bg-[#9fc963]",step === i ? "font-bold text-primary" : "text-muted-foreground")}>
          {i < step ? <Check className="size-4"/> : i+1} {label}
        </li>)}
      </ol>}
      <div key={step} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {step === 0 && providers.map(p => {
            const count = savedFor(p).length;
            return <button type="button" key={p.type} aria-pressed={p === provider} onClick={() => choose(p)}
              className={cn(row,"hover:bg-muted",p === provider && "border-primary bg-primary/5 ring-1 ring-primary")}>
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-primary"><p.icon className="size-5" /></span>
              <span className="flex-1"><strong>{p.name}</strong><span className="block text-xs text-muted-foreground">{p.hint}</span>
                {count > 0 && <span className="text-xs font-medium text-primary">{count} saved account{count === 1 ? "" : "s"}</span>}</span>
              {p === provider ? <CircleCheck className="size-5 text-primary"/> : <span className="size-5 rounded-full border" />}
            </button>;
          })}
          {step === 1 && provider && <>
            {accounts.isError && <p role="status" className="text-sm">Saved accounts unavailable. You can still connect manually.</p>}
            {(savedFor(provider).length > 0 || meter || provider.type === "solaredge_api") &&
              <Label className="block">Connection
                <select className={select} value={method} onChange={e => {setMethod(e.target.value);setAdvanced(false);setError("");setDetails({});setPassword("");setApiKey("");setSecret("");}}>
                  {savedFor(provider).map(a => <option key={a.id} value={a.id}>Saved · {a.name}{a.count > 1 ? " + "+(a.count-1) : ""} · {formatScraperLabel(a.scraperType)}</option>)}
                  {meter && <option value="public">Public meter</option>}
                  <option value="direct">{provider.type === "solaredge_api" ? "New API key" : "New login"}</option>
                  {provider.type === "solaredge_api" && <option value="browser">New portal login</option>}
                </select>
              </Label>}
            {saved && <p className="rounded-lg bg-muted p-3 text-sm">Use the {formatScraperLabel(saved.scraperType)} connection saved for <b>{saved.name}</b>.</p>}
            {manual && <Label className="block">Site name<Input required maxLength={200} className="mt-2" data-testid="input-name" value={name} onChange={e => setName(e.target.value)} /></Label>}
            {sma && <Label className="block">SMA system ID<Input inputMode="numeric" className="mt-2" data-testid="input-site-identifier" value={system} onChange={e => setSystem(e.target.value)} />
              <span className="mt-2 block text-xs text-muted-foreground">Use the number after ennexos.sunnyportal.com/ in the dashboard URL.</span></Label>}
            {meter && <Label className="block">Meter address<Input type="url" required className="mt-2" placeholder="https://meter.egauge.io" value={address} onChange={e => setAddress(e.target.value)} /></Label>}
            {!saved && method !== "public" && <>
              {advanced ? <Label className="block">Secret key prefix<Input className="mt-2" required pattern="[A-Z][A-Z0-9_]*" placeholder="SOLAR_PORTAL_1" value={secret} onChange={e => setSecret(e.target.value)} />
                <span className="mt-2 block text-xs text-muted-foreground">Uses {secret || "PREFIX"}{api ? "_API_KEY" : "_USERNAME and "+(secret || "PREFIX")+"_PASSWORD"}.</span></Label>
                : api ? <Label className="block">SolarEdge API key<Input type="password" required className="mt-2" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value)} />
                  <span className="mt-2 block text-xs text-muted-foreground">In SolarEdge, open Admin → Site Access → API Access.</span></Label>
                : <>
                  <Label className="block">Username<Input className="mt-2" required autoComplete="username" data-testid="input-username" value={username} onChange={e => setUsername(e.target.value)} /></Label>
                  <Label className="block">Password<Input className="mt-2" type="password" required autoComplete="current-password" data-testid="input-password" value={password} onChange={e => setPassword(e.target.value)} /></Label>
                </>}
              <Button type="button" variant="ghost" className="text-primary" onClick={() => setAdvanced(!advanced)}>
                {advanced ? "Enter credentials directly" : "Advanced · Use stored secret"}
              </Button>
            </>}
          </>}
          {step === 2 && <>
            {!manual && choices.length > 0 && <div className="flex items-center justify-between text-sm">
              <b aria-live="polite">{selected.length} selected</b>
              <Button type="button" variant="ghost" onClick={() => setPicked(selected.length === choices.length ? [] : choices.map(c => c.siteId))}>
                {selected.length === choices.length ? "Clear selection" : "Select all available"}</Button>
            </div>}
            {candidates.map(c => {
              const duplicate = match(c);
              const extra = details[c.siteId] ?? {};
              const update = (key:string,value:string) => setDetails(old => ({...old,[c.siteId]:{...extra,[key]:value}}));
              return <div key={c.siteId} className="space-y-2">
                <label className={cn(row,duplicate && "bg-muted",!duplicate && picked.includes(c.siteId) && "border-primary bg-primary/5")}>
                  {!manual && <Checkbox disabled={!!duplicate} checked={!duplicate && picked.includes(c.siteId)} onCheckedChange={() => toggle(c.siteId)} />}
                  <span className="min-w-0 flex-1"><b>{c.siteName}</b><span className="block text-xs text-muted-foreground">{meter ? "" : "Site ID "}{c.siteId}</span>
                    {duplicate && <span className="block text-xs font-medium">{duplicate.archivedAt ? "Archived · Restore in Manage sites" : "Already added"} · {duplicate.name}</span>}</span>
                </label>
                {selected.includes(c) && <details className="text-sm">
                  <summary className="cursor-pointer py-2 font-medium text-primary">Capacity and notes (optional)</summary>
                  <div className="grid grid-cols-2 gap-3 pb-2">
                    {["dc","ac"].map(key => <Label key={key}>{key.toUpperCase()} capacity (kW)
                      <Input type="number" min="0" step="any" max="1000000000" value={extra[key] ?? ""} onChange={e => update(key,e.target.value)} /></Label>)}
                  </div>
                  <Label>System notes<Textarea maxLength={5000} value={extra.notes ?? ""} onChange={e => update("notes",e.target.value)} /></Label>
                </details>}
              </div>;
            })}
            {meter && choices.length > 0 && <>
              <p className="text-sm font-medium">Choose production registers</p>
              {registers.map(r => <label className={row} key={r.idx}>
                <Checkbox checked={picked.includes(String(r.idx))} onCheckedChange={() => {setAutoRegisters(false);toggle(String(r.idx));}} />
                <span>{r.name} · {r.idx}{r.isRecommendedSolar && " · Recommended"}
                  <span className="block text-xs text-muted-foreground">{r.type}{r.rate !== undefined && " · "+Math.round(r.rate)+" W"}</span></span>
              </label>)}
            </>}
            {choices.length > 0 && <Label className="block">{manual ? "Site time zone" : "Time zone for this import"}
              <select className={select} value={timezone} onChange={e => setTimezone(e.target.value)}>
                {US_TIMEZONES.map(z => <option value={z.value} key={z.value}>{z.label}</option>)}
              </select></Label>}
          </>}
          {step === 3 && created.map((label,i) => <div className={row} key={i}><Clock3 className="size-4 shrink-0 text-primary"/>{label}</div>)}
        </fieldset>
      </div>
      {error && <p role="alert" className="max-h-24 overflow-y-auto p-4 text-sm text-destructive">{error}</p>}
      <div className={footerStyle}>
        {step !== 3 && <Button type="button" className="mr-auto" variant="outline" disabled={busy} onClick={() => step ? advance(step-1) : close()}>{step ? "Back" : "Cancel"}</Button>}
        <Button type="submit" disabled={busy || !provider || (step === 2 && (!selected.length || (meter && !picked.length)))}>
          {busy && <Loader2 className="animate-spin" />}{busy ? step === 2 ? "Adding…" : "Checking…" : action}
        </Button>
      </div>
    </form>
  );
}
