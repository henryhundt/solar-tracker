import { SMA_PORTAL_URL, SMA_SITE_HELP, smaSiteIdSchema } from "@shared/sma";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatScraperLabel, isUsableUrl } from "@/lib/site-display";
import { SiteStatus } from "@/components/dashboard/SiteStatus";
import { useScrapeSite } from "@/hooks/use-sites";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useState } from "react";
import { useUpdateSite } from "@/hooks/use-sites";
import { Archive, Download, ExternalLink, RefreshCw, Key, User, Search, Loader2, CheckCircle2, Zap, AlertCircle, Sun } from "lucide-react";
import { US_TIMEZONES, SiteFields, MonitoringProvider, errorTab, formSchema, type FormValues, sheetStyle, headerStyle, footerStyle } from "./SiteForm";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { scraperTypeSchema, type PublicSite } from "@shared/schema";
import {
  buildAlsoEnergyProviderConfig,
  getAlsoEnergyApiSiteId,
  parseAlsoEnergyProviderConfig,
} from "@shared/alsoenergy";
import {
  getRecommendedEGaugeRegisterIds,
  parseEGaugeProviderConfig,
  toEGaugeSelectedRegisters,
  type EGaugeRegisterInspection,
  type EGaugeSelectionMode,
} from "@shared/egauge";
import { apiRequest } from "@/lib/queryClient";

type CredentialMode = "direct" | "secret";

interface EditSiteDialogProps {
  site: PublicSite;
  onClose: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

export function EditSiteDialog({ site, onClose, onArchive, onRestore, onDelete }: EditSiteDialogProps) {
  const archived = !!site.archivedAt;
  const sync = useScrapeSite();
  const syncing = site.status === "scraping" || sync.isPending;
  const initialEGaugeConfig = parseEGaugeProviderConfig(site.providerConfig);
  const initialAlsoEnergyConfig = parseAlsoEnergyProviderConfig(site.providerConfig);
  const initialCredentialMode: CredentialMode = site.credentialKey ? "secret" : "direct";
  const [credentialMode, setCredentialMode] = useState<CredentialMode>(initialCredentialMode);
  const [discoveredSites, setDiscoveredSites] = useState<Array<{ siteId: string; siteName: string; apiSiteId?: string | null }>>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [alsoEnergyApiSiteId, setAlsoEnergyApiSiteId] = useState(initialAlsoEnergyConfig?.apiSiteId ?? getAlsoEnergyApiSiteId(site) ?? "");
  const [isInspectingEGauge, setIsInspectingEGauge] = useState(false);
  const [eGaugeRegisters, setEGaugeRegisters] = useState<EGaugeRegisterInspection[]>(
    (initialEGaugeConfig?.selectedRegisters ?? []).map((register) => ({
      ...register,
      isRecommendedSolar: false,
    }))
  );
  const [selectedEGaugeRegisterIds, setSelectedEGaugeRegisterIds] = useState<Set<number>>(
    new Set((initialEGaugeConfig?.selectedRegisters ?? []).map((register) => register.idx))
  );
  const [eGaugeSelectionMode, setEGaugeSelectionMode] = useState<EGaugeSelectionMode>(
    initialEGaugeConfig?.selectionMode ?? "manual"
  );
  const [eGaugeInspectError, setEGaugeInspectError] = useState<string | null>(null);
  const { mutate, isPending, error } = useUpdateSite();

  const { register, handleSubmit, formState: { errors }, setValue, watch } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: site.name,
      url: site.url,
      timezone: site.timezone,
      acCapacityKw: site.acCapacityKw ?? null,
      dcCapacityKw: site.dcCapacityKw ?? null,
      notes: site.notes ?? "",
      username: "",
      password: "",
      apiKey: "",
      credentialKey: site.credentialKey || "",
      siteIdentifier: site.siteIdentifier || "",
      providerConfig: site.providerConfig ?? null,
      scraperType: site.scraperType,
    }
  });

  const scraperType = watch("scraperType");
  const currentScraperType = scraperType || "mock";
  const isAlsoEnergy = currentScraperType === "alsoenergy";
  const isSolarEdgeApi = currentScraperType === "solaredge_api";
  const isSolarEdgeBrowser = currentScraperType === "solaredge_browser";
  const isSolarEdge = isSolarEdgeApi || isSolarEdgeBrowser;
  const [tab, setTab] = useState("Site details");

  const handleScraperTypeChange = (val: string) => {
    const parsedType = scraperTypeSchema.safeParse(val);
    if (!parsedType.success) return;
    setValidationError(null);
    setValue("scraperType", parsedType.data);
    setDiscoveredSites([]);
    setDiscoveryError(null);
    setEGaugeRegisters([]);
    setSelectedEGaugeRegisterIds(new Set());
    setEGaugeSelectionMode("manual");
    setEGaugeInspectError(null);
    if (val === "sma_browser") {
      setValue("url", SMA_PORTAL_URL);
      setValue("apiKey", "");
      setValue("siteIdentifier", "");
    } else if (val === "egauge") {
      setCredentialMode("direct");
      setValue("apiKey", "");
      setValue("siteIdentifier", "");
    } else if (val === "solaredge_api") {
      setCredentialMode("direct");
      setValue("username", "");
      setValue("password", "");
    }
  };

  const needsCredentials = currentScraperType !== "solaredge_api";
  const needsApiKey = currentScraperType === "solaredge_api";
  const showSiteIdentifierField = currentScraperType !== "egauge";
  const siteIdentifierLabel = currentScraperType === "sma_browser"
    ? "SMA System ID"
    : currentScraperType === "solaredge_api"
    ? "Site ID (from SolarEdge portal URL)"
    : currentScraperType === "alsoenergy"
    ? "Also Energy PowerTrack Site Key"
    : currentScraperType === "solaredge_browser"
    ? "SolarEdge Site ID or Site Name"
    : "Portal Site Name (optional)";
  const discoveryProviderName = isAlsoEnergy ? "Also Energy" : "SolarEdge";
  const discoveryButtonLabel = isSolarEdgeApi ? "Discover Sites from API Key" : "Discover Sites from Account";
  const discoveryLoadingLabel = isSolarEdgeApi ? "Checking API key..." : "Discovering...";
  const apiSecretHelperText = `Uses secret: ${watch("credentialKey") || "KEY"}_API_KEY`;

  const [validationError, setMessage] = useState<string | null>(null);

  const setValidationError = (message: string | null) => {
    setMessage(message);
    if (message) setTab("Connection");
  };

  const toggleEGaugeRegisterSelection = (registerId: number) => {
    setSelectedEGaugeRegisterIds((previous) => {
      const next = new Set(previous);
      if (next.has(registerId)) {
        next.delete(registerId);
      } else {
        next.add(registerId);
      }
      return next;
    });
    setEGaugeSelectionMode("manual");
  };

  const useRecommendedEGaugeRegisters = () => {
    const recommendedIds = getRecommendedEGaugeRegisterIds(eGaugeRegisters);
    setSelectedEGaugeRegisterIds(new Set(recommendedIds));
    setEGaugeSelectionMode(recommendedIds.length > 0 ? "auto" : "manual");
  };

  const handleDiscoverSites = async () => {
    setIsDiscovering(true);
    setDiscoveryError(null);
    setDiscoveredSites([]);

    try {
      const username = watch("username");
      const password = watch("password");
      const credKey = watch("credentialKey");
      const apiKey = watch("apiKey");

      const response = await apiRequest(
        "POST",
        isAlsoEnergy ? "/api/alsoenergy/discover" : "/api/solaredge/discover",
        isAlsoEnergy
          ? {
              siteId: site.id,
              username: credentialMode === "direct" ? username : "",
              password: credentialMode === "direct" ? password : "",
              credentialKey: credentialMode === "secret" ? credKey : "",
              url: "",
            }
          : {
              siteId: site.id,
              scraperType: currentScraperType,
              username: isSolarEdgeBrowser && credentialMode === "direct" ? username : "",
              password: isSolarEdgeBrowser && credentialMode === "direct" ? password : "",
              credentialKey: credentialMode === "secret" ? credKey : "",
              apiKey: isSolarEdgeApi && credentialMode === "direct" ? apiKey : "",
            }
      );

      const data = await response.json();
      if (data.sites && data.sites.length > 0) {
        setDiscoveredSites(data.sites);
      } else {
        setDiscoveryError(`No ${discoveryProviderName} sites were found for this account.`);
      }
    } catch (error: any) {
      setDiscoveryError(error.message || `Failed to discover ${discoveryProviderName} sites. Check your credentials.`);
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleInspectEGauge = async () => {
    setIsInspectingEGauge(true);
    setEGaugeInspectError(null);

    try {
      const response = await apiRequest("POST", "/api/egauge/test", {
        siteId: site.id,
        url: watch("url"),
        username: credentialMode === "direct" ? watch("username") : "",
        password: credentialMode === "direct" ? watch("password") : "",
        credentialKey: credentialMode === "secret" ? watch("credentialKey") : "",
      });
      const data = await response.json();

      if (!data.success || !Array.isArray(data.registers)) {
        setEGaugeRegisters([]);
        setSelectedEGaugeRegisterIds(new Set());
        setEGaugeSelectionMode("manual");
        setEGaugeInspectError(data.error || "Inspecting eGauge registers failed.");
        return;
      }

      setEGaugeRegisters(data.registers);
      const availableIds = new Set(data.registers.map((register: EGaugeRegisterInspection) => register.idx));
      const preservedSelection = Array.from(selectedEGaugeRegisterIds).filter((id) => availableIds.has(id));

      if (preservedSelection.length > 0) {
        setSelectedEGaugeRegisterIds(new Set(preservedSelection));
      } else {
        const recommendedIds = getRecommendedEGaugeRegisterIds(data.registers);
        setSelectedEGaugeRegisterIds(new Set(recommendedIds));
        setEGaugeSelectionMode(recommendedIds.length > 0 ? "auto" : "manual");
      }
    } catch (error: any) {
      setEGaugeRegisters([]);
      setSelectedEGaugeRegisterIds(new Set());
      setEGaugeSelectionMode("manual");
      setEGaugeInspectError(error.message || "Inspect failed unexpectedly.");
    } finally {
      setIsInspectingEGauge(false);
    }
  };

  const onSubmit = (data: FormValues) => {
    setValidationError(null);
    const submitData: Partial<FormValues> = { ...data };
    if (submitData.scraperType === "sma_browser") {
      const id = smaSiteIdSchema.safeParse(submitData.siteIdentifier);
      if (!id.success) {
        setValidationError(id.error.issues[0].message);
        return;
      }
      submitData.siteIdentifier = id.data;
      submitData.url = SMA_PORTAL_URL;
      submitData.apiKey = "";
    }
    submitData.providerConfig = null;
    submitData.notes = submitData.notes?.trim() ? submitData.notes.trim() : null;

    if (submitData.scraperType === "solaredge_api") {
      if (credentialMode === "direct") {
        const hasExistingDirectApiKey = !site.credentialKey && site.hasDirectApiKey;
        if ((!submitData.apiKey || submitData.apiKey.trim() === "") && !hasExistingDirectApiKey) {
          setValidationError("API key is required for SolarEdge API");
          return;
        }
        submitData.credentialKey = "";
      } else {
        if (!submitData.credentialKey || submitData.credentialKey.trim() === "") {
          setValidationError("Credential key is required when using a stored SolarEdge API key");
          return;
        }
        submitData.apiKey = "";
      }
      if (!submitData.siteIdentifier || submitData.siteIdentifier.trim() === "") {
        setValidationError("Site ID is required for SolarEdge API");
        return;
      }
      submitData.username = "";
      submitData.password = "";
      submitData.providerConfig = null;
    } else if (submitData.scraperType === "egauge") {
      const selectedRegisters = toEGaugeSelectedRegisters(eGaugeRegisters, selectedEGaugeRegisterIds);
      if (eGaugeRegisters.length === 0) {
        setValidationError("Inspect the eGauge meter and select one or more production registers before saving.");
        return;
      }
      if (selectedRegisters.length === 0) {
        setValidationError("Select at least one eGauge production register.");
        return;
      }

      submitData.apiKey = "";
      submitData.siteIdentifier = "";
      submitData.providerConfig = {
        selectionMode: eGaugeSelectionMode,
        selectedRegisters,
      };

      if (credentialMode === "direct") {
        submitData.credentialKey = "";
        if (!data.password) {
          delete submitData.password;
        }
      } else {
        if (!submitData.credentialKey || submitData.credentialKey.trim() === "") {
          setValidationError("Credential key is required when using stored secrets");
          return;
        }
        submitData.username = "";
        submitData.password = "";
      }
    } else if (submitData.scraperType === "alsoenergy") {
      if (credentialMode === "direct") {
        const hasExistingCredentials = !site.credentialKey && site.hasDirectCredentials;
        if ((!submitData.username || submitData.username.trim() === "") && !hasExistingCredentials) {
          setValidationError("Username is required for Also Energy");
          return;
        }
        submitData.credentialKey = "";
        if (!data.password) {
          delete submitData.password;
        }
      } else {
        if (!submitData.credentialKey || submitData.credentialKey.trim() === "") {
          setValidationError("Credential key is required when using stored secrets");
          return;
        }
        submitData.username = "";
        submitData.password = "";
      }
      if (!submitData.siteIdentifier || submitData.siteIdentifier.trim() === "") {
        setValidationError("A PowerTrack site key is required for Also Energy. Use 'Discover Sites' to auto-fill it.");
        return;
      }
      submitData.apiKey = "";
      submitData.siteIdentifier = submitData.siteIdentifier.trim().toUpperCase();
      submitData.providerConfig = buildAlsoEnergyProviderConfig({
        browserSiteKey: submitData.siteIdentifier,
        apiSiteId: alsoEnergyApiSiteId,
      });
    } else if (submitData.scraperType !== "mock") {
      if (credentialMode === "direct") {
        const hasExistingCredentials = !site.credentialKey && site.hasDirectCredentials;
        if ((!submitData.username || submitData.username.trim() === "") && !hasExistingCredentials) {
          setValidationError("Username is required");
          return;
        }
        submitData.credentialKey = "";
        if (!data.password) {
          delete submitData.password;
        }
      } else {
        if (!submitData.credentialKey || submitData.credentialKey.trim() === "") {
          setValidationError("Credential key is required when using stored secrets");
          return;
        }
        submitData.username = "";
        submitData.password = "";
      }
    } else {
      if (credentialMode === "secret") {
        submitData.username = "";
        submitData.password = "";
      } else {
        submitData.credentialKey = "";
        if (!data.password) {
          delete submitData.password;
        }
      }
      submitData.providerConfig = null;
    }

    if (!data.apiKey) {
      delete submitData.apiKey;
    }

    mutate({ id: site.id, ...submitData }, { onSuccess: onClose });
  };

  return (
    <Sheet open onOpenChange={open => { if (!open && !isPending) onClose(); }}>
      <SheetContent className={sheetStyle}>
        <SheetHeader className={headerStyle}>
          <SheetTitle className="line-clamp-2 font-sans text-xl tracking-tight">{site.name}</SheetTitle>
          <SheetDescription className="line-clamp-2">
            {formatScraperLabel(site.scraperType)}{site.siteIdentifier && " · Site ID " + site.siteIdentifier}
          </SheetDescription>
        </SheetHeader>
        <form className="flex min-h-0 flex-1 flex-col" noValidate
          onSubmit={event => {
            if (archived || syncing || isPending) return event.preventDefault();
            void handleSubmit(onSubmit, invalid => {
              setValidationError(null);
              setTab(errorTab(invalid));
            })(event);
          }}>
          <SiteFields editing archived={archived} tab={tab} setTab={setTab} register={register} errors={errors}
            details={<>
              <div className="space-y-2">
                <Label htmlFor="edit-timezone">Time zone</Label>
                <Input readOnly={archived} id="edit-timezone" list="site-zones" placeholder="America/Chicago" {...register("timezone")} className="rounded-lg font-mono" data-testid="input-edit-timezone" />
                <datalist id="site-zones">
                  {US_TIMEZONES.map(zone => <option key={zone.value} value={zone.value}>{zone.label}</option>)}
                </datalist>
                {errors.timezone ? (
                  <span className="text-xs text-red-500">{errors.timezone.message}</span>
                ) : (
                  <p className="text-xs text-muted-foreground">Choose a local time zone or enter a city identifier such as America/Chicago.</p>
                )}
              </div>
              <div className="space-y-2 rounded-lg bg-muted/60 p-3 text-sm">
                {site.archivedAt ? <p>Archived {new Date(site.archivedAt).toLocaleDateString()}. Restore to edit this site.</p>
                  : <SiteStatus site={site} />}
                <p>Last sync {site.lastSyncedAt ? new Date(site.lastSyncedAt).toLocaleString() : "never"}</p>
                {site.status === "error" && site.lastError && <p className="text-rose-800">{site.lastError}</p>}
              </div>
            </>}
            connection={archived ? <>
              <p>Monitoring Provider · {formatScraperLabel(site.scraperType)}</p>
              <p>Portal URL · {site.url || "—"}</p>
              <p>Site ID · {site.siteIdentifier || "—"}</p>
              {eGaugeRegisters.map(register => <p key={register.idx}>{register.name}</p>)}
            </> : <>
              <MonitoringProvider editing value={currentScraperType} onChange={handleScraperTypeChange} />
              <div className="space-y-2">
                <Label htmlFor="edit-url">Portal URL</Label>
                <Input id="edit-url" placeholder="https://portal.solar-provider.com" {...register("url")} className="rounded-lg" data-testid="input-edit-url" />
                {errors.url && <span className="text-xs text-red-500">{errors.url.message}</span>}
              </div>
              {showSiteIdentifierField && (
                <div className="space-y-2">
                  <Label htmlFor="edit-siteIdentifier">{siteIdentifierLabel}</Label>
                  <Input
                    id="edit-siteIdentifier"
                    placeholder={currentScraperType === "sma_browser" ? "e.g. 12345678" : currentScraperType === "solaredge_api" ? "e.g. 1234567" : currentScraperType === "alsoenergy" ? "e.g. S41121" : "e.g. Main Building"}
                    {...register("siteIdentifier")}
                    className="rounded-lg"
                    data-testid="input-edit-site-identifier"
                  />
                  <p className="text-xs text-muted-foreground">
                    {currentScraperType === "sma_browser" ? SMA_SITE_HELP : currentScraperType === "solaredge_api"
                      ? "The numeric Site ID from your SolarEdge portal URL"
                      : currentScraperType === "alsoenergy"
                      ? "Discover fills a PowerTrack site key like S41121. Keep this even if you later add an API site ID below."
                      : "For multi-site portals, enter the exact site name."}
                  </p>
                </div>
              )}

              {currentScraperType === "alsoenergy" && (
                <div className="space-y-2">
                  <Label htmlFor="edit-alsoenergy-api-site-id">Also Energy API Site ID (optional)</Label>
                  <Input
                    id="edit-alsoenergy-api-site-id"
                    value={alsoEnergyApiSiteId}
                    onChange={(event) => setAlsoEnergyApiSiteId(event.target.value)}
                    placeholder="e.g. 12345"
                    className="rounded-lg"
                    data-testid="input-edit-alsoenergy-api-site-id"
                  />
                  <p className="text-xs text-muted-foreground">
                    Leave blank for login-only accounts. If API access is enabled later, add the numeric site ID here and we will prefer the hourly API path.
                  </p>
                </div>
              )}

              {(site.hasDirectApiKey || site.hasDirectCredentials) && currentScraperType === site.scraperType && credentialMode === "direct" && (
                <p className="text-sm text-muted-foreground">Leave credential fields blank to keep saved credentials.</p>
              )}
              {needsApiKey && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>API Key Source</Label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant={credentialMode === "direct" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setCredentialMode("direct")}
                        className="flex-1 rounded-lg"
                        data-testid="button-edit-api-direct"
                      >
                        <Key className="w-4 h-4" />
                        Enter API Key
                      </Button>
                      <Button
                        type="button"
                        variant={credentialMode === "secret" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setCredentialMode("secret")}
                        className="flex-1 rounded-lg"
                        data-testid="button-edit-api-secret"
                      >
                        <Key className="w-4 h-4" />
                        Use Stored Secret
                      </Button>
                    </div>
                  </div>

                  {credentialMode === "direct" ? (
                    <div className="space-y-2">
                      <Label htmlFor="edit-apiKey">API Key</Label>
                      <Input
                        id="edit-apiKey"
                        type="password"
                        placeholder={site.credentialKey ? "Enter API key to switch from secret mode" : "Leave blank to keep current"}
                        {...register("apiKey")}
                        className="rounded-lg font-mono"
                        data-testid="input-edit-api-key"
                      />
                      <p className="text-xs text-muted-foreground">
                        Generate from: SolarEdge Portal → Admin → Site Access → API Access
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="edit-credentialKey-api">Secret Key Prefix</Label>
                      <Input
                        id="edit-credentialKey-api"
                        placeholder="e.g. SOLAR_PORTAL_1"
                        {...register("credentialKey")}
                        className="rounded-lg font-mono"
                        data-testid="input-edit-api-credential-key"
                      />
                      <p className="text-xs text-muted-foreground">
                        {apiSecretHelperText}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {needsCredentials && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Credential Source</Label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant={credentialMode === "direct" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setCredentialMode("direct")}
                        className="flex-1 rounded-lg"
                        data-testid="button-edit-credential-direct"
                      >
                        <User className="w-4 h-4" />
                        Enter Credentials
                      </Button>
                      <Button
                        type="button"
                        variant={credentialMode === "secret" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setCredentialMode("secret")}
                        className="flex-1 rounded-lg"
                        data-testid="button-edit-credential-secret"
                      >
                        <Key className="w-4 h-4" />
                        Use Stored Secret
                      </Button>
                    </div>
                  </div>

                  {credentialMode === "direct" ? (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="edit-username">Username</Label>
                        <Input id="edit-username" {...register("username")} className="rounded-lg" data-testid="input-edit-username" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-password">Password</Label>
                        <Input id="edit-password" type="password" placeholder="Leave blank to keep current" {...register("password")} className="rounded-lg" data-testid="input-edit-password" />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="edit-credentialKey">Secret Key Prefix</Label>
                      <Input
                        id="edit-credentialKey"
                        placeholder="e.g. SOLAR_PORTAL_1"
                        {...register("credentialKey")}
                        className="rounded-lg font-mono"
                        data-testid="input-edit-credential-key"
                      />
                      <p className="text-xs text-muted-foreground">
                        Uses secrets: {watch("credentialKey") || "KEY"}_USERNAME, {watch("credentialKey") || "KEY"}_PASSWORD, {watch("credentialKey") || "KEY"}_URL
                      </p>
                    </div>
                  )}
                </div>
              )}

              {currentScraperType === "egauge" && (
                <p className="text-xs text-muted-foreground">
                  Username and password are optional for classic eGauge proxy meters that only expose the legacy XML API.
                  They are still required for JSON WebAPI access.
                </p>
              )}

              {currentScraperType === "egauge" && (
                <div className="space-y-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleInspectEGauge}
                    disabled={isInspectingEGauge}
                    className="w-full rounded-lg"
                    data-testid="button-edit-inspect-egauge"
                  >
                    {isInspectingEGauge ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Inspecting Registers...
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4" />
                        Inspect eGauge Registers
                      </>
                    )}
                  </Button>

                  {(eGaugeInspectError || eGaugeRegisters.length > 0) && (
                    <div
                      className={`p-3 rounded-lg border text-sm space-y-2 ${
                        eGaugeRegisters.length > 0
                          ? "bg-green-50 border-green-200 dark:bg-green-950/30 dark:border-green-800"
                          : "bg-destructive/10 border-destructive/20"
                      }`}
                      data-testid="panel-edit-egauge-registers"
                    >
                      {eGaugeRegisters.length > 0 ? (
                        <>
                          <div className="flex items-center gap-2 text-green-700 dark:text-green-400 font-medium">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            Meter inspected successfully
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              Selected {selectedEGaugeRegisterIds.size} of {eGaugeRegisters.length} register(s)
                            </span>
                            <span className="uppercase tracking-wide">
                              Mode: {eGaugeSelectionMode}
                            </span>
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs text-muted-foreground font-medium">
                                Registers found ({eGaugeRegisters.length}):
                              </p>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={useRecommendedEGaugeRegisters}
                                className="h-7 px-2 text-xs"
                                disabled={getRecommendedEGaugeRegisterIds(eGaugeRegisters).length === 0}
                              >
                                Use Recommended
                              </Button>
                            </div>
                            <div className="max-h-36 overflow-y-auto space-y-1">
                              {eGaugeRegisters.map((register) => (
                                <label
                                  key={register.idx}
                                  className="flex items-center gap-3 rounded-lg px-2 py-1 hover:bg-background/60 cursor-pointer"
                                  data-testid={`row-edit-egauge-register-${register.idx}`}
                                >
                                  <Checkbox
                                    checked={selectedEGaugeRegisterIds.has(register.idx)}
                                    onCheckedChange={() => toggleEGaugeRegisterSelection(register.idx)}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <span className="text-xs font-mono block truncate">{register.name}</span>
                                    <span className="text-[11px] text-muted-foreground">
                                      IDX {register.idx}
                                      {typeof register.rate === "number" ? ` • ${Math.round(register.rate)} W now` : ""}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <Badge variant="outline" className="text-xs py-0 px-1.5">
                                      {register.type}
                                    </Badge>
                                    {register.isRecommendedSolar && (
                                      <Badge className="text-xs py-0 px-1.5 bg-yellow-500 text-white border-0">
                                        <Sun className="w-3 h-3 mr-0.5" />
                                        Recommended
                                      </Badge>
                                    )}
                                  </div>
                                </label>
                              ))}
                            </div>
                            {getRecommendedEGaugeRegisterIds(eGaugeRegisters).length === 0 && (
                              <p className="text-xs text-muted-foreground">
                                No obvious solar registers were detected automatically. Choose the production registers manually.
                              </p>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="flex items-start gap-2 text-destructive">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{eGaugeInspectError || "Register inspection failed."}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(isAlsoEnergy || isSolarEdge) && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">
                    {isSolarEdgeApi
                      ? "Find SolarEdge sites using an API key or stored secret."
                      : "Find sites using the credentials for this account."}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDiscoverSites}
                    disabled={isDiscovering}
                    className="rounded-lg w-full"
                    data-testid="button-edit-discover-sites"
                  >
                    {isDiscovering ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {discoveryLoadingLabel}
                      </>
                    ) : (
                      <>
                        <Search className="w-4 h-4" />
                        {discoveryButtonLabel}
                      </>
                    )}
                  </Button>
                  {discoveryError && (
                    <p className="text-xs text-red-500" data-testid="text-edit-discovery-error">{discoveryError}</p>
                  )}
                  {discoveredSites.length > 0 && (
                    <div className="border rounded-lg p-3 space-y-1 max-h-40 overflow-y-auto" data-testid="list-edit-discovered-sites">
                      <p className="text-xs font-medium text-muted-foreground mb-2">Found {discoveredSites.length} site(s) — click to select:</p>
                      {discoveredSites.map((s) => (
                        <button
                          key={s.siteId}
                          type="button"
                          className="w-full text-left px-3 py-2 rounded-lg hover:bg-accent text-sm transition-colors"
                          data-testid={`button-edit-select-site-${s.siteId}`}
                          onClick={() => {
                            setValue("siteIdentifier", String(s.siteId));
                            if (isAlsoEnergy) {
                              setAlsoEnergyApiSiteId(s.apiSiteId ?? "");
                            }
                          }}
                        >
                          <span className="font-medium">{s.siteName}</span>
                          <span className="text-muted-foreground ml-2">
                            {isAlsoEnergy ? "Key" : "Site ID"}: {s.siteId}
                            {isAlsoEnergy && s.apiSiteId ? ` • API ID: ${s.apiSiteId}` : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {isUsableUrl(site.url) && <a href={site.url} className="flex items-center gap-2 text-sm text-primary" target="_blank" rel="noreferrer"><ExternalLink className="size-4" />Open portal</a>}
                <Button type="button" variant="outline" disabled={syncing || isPending} onClick={() => sync.mutate(site.id)}>
                  <RefreshCw />{syncing ? "Syncing…" : "Sync now"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Sync uses the saved connection.</p>
            </>}
          />
          {(validationError || error || errors.credentialKey || syncing) && (
            <p role="alert" className="max-h-24 overflow-auto px-4 py-2 text-sm text-rose-800" data-testid="text-edit-validation-error">
              {syncing ? "Wait for the sync to finish before saving." : validationError || errors.credentialKey?.message || error?.message}
            </p>
          )}
          <div className={footerStyle}>
            {archived ? <>
              <Button asChild variant="ghost" className="mr-auto px-1"><a href={"/api/readings/export?siteId=" + site.id}><Download />Export CSV</a></Button>
              <Button type="button" variant="ghost" className="px-1 text-destructive" onClick={onDelete}>Delete</Button>
              <Button type="button" onClick={onRestore}>Restore</Button>
            </> : <>
              <Button type="button" variant="ghost" className="mr-auto px-1" onClick={onArchive} disabled={syncing || isPending}><Archive />Archive</Button>
              <Button type="button" variant="outline" className="px-2" onClick={onClose} disabled={isPending}>Cancel</Button>
              <Button type="submit" className="px-3" disabled={syncing || isPending} data-testid="button-save-site">
                {isPending ? "Saving…" : "Save changes"}
              </Button>
            </>}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
