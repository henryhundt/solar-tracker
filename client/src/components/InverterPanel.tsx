import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PublicSite } from "@shared/schema";
import type { InverterOverview, InverterReading } from "@shared/inverters";
import { apiRequest } from "@/lib/queryClient";

export function InverterPanel({ site }: { site: PublicSite }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="rounded-2xl border p-4" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Inverter performance</summary>
      {open && <InverterReadings site={site} />}
    </details>
  );
}

export function InverterReadings({ site }: { site: PublicSite }) {
  const url = `/api/sites/${site.id}/inverters`;
  const query = useQuery<InverterOverview[]>({
    queryKey: [url, site.lastSyncedAt],
    queryFn: async () => (await apiRequest("GET", url)).json(),
    staleTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const [deviceId, setDeviceId] = useState("");
  const history = useQuery<InverterReading[]>({
    queryKey: [url, deviceId, site.lastSyncedAt],
    queryFn: async () => (await apiRequest("GET", `${url}?deviceId=${encodeURIComponent(deviceId)}`)).json(),
    enabled: !!deviceId,
    staleTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const health = site.health;
  const formatter = new Intl.DateTimeFormat(undefined, {
    timeZone: site.timezone, month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });

  return (
        <div className="mt-3 text-sm">
          {health?.telemetryOutcome && (
            <div className="mb-3 rounded-lg bg-muted/50 px-3 py-2 text-xs leading-5">
              <p className="font-semibold">{{
                ok: "Inverter power received",
                partial: "Partial inverter data",
                failed: "Inverter check failed",
                empty: "No inverter power returned",
              }[health.telemetryOutcome]}</p>
              <p>{health.telemetryDevices} {health.telemetryDevices === 1 ? "device" : "devices"} reported power{health.telemetryCheckedAt && ` · Checked ${formatter.format(new Date(health.telemetryCheckedAt))}`}</p>
              <p>Last successful collection {health.telemetrySuccessAt ? formatter.format(new Date(health.telemetrySuccessAt)) : "not recorded"}</p>
            </div>
          )}
          {query.isLoading && <p role="status">Loading inverter readings…</p>}
          {query.isError && <button onClick={() => query.refetch()}>Couldn’t load inverter readings. Retry</button>}
          {query.data?.length === 0 && <p className="text-muted-foreground">
            No inverter readings received yet. Device readings appear after a sync when the monitoring portal reports inverter power.
          </p>}
          {query.data?.slice().sort((a, b) => Number(!!b.faults?.length) - Number(!!a.faults?.length)).map(row => (
            <article key={row.deviceId} className="grid min-w-0 items-start gap-2 border-t py-3 last:pb-0 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)] lg:gap-x-4">
              <header>
                <h3 className="font-sans font-semibold tracking-normal">{row.name}</h3>
                <small className="text-muted-foreground">{row.deviceId}</small>
              </header>
              <dl className="grid grid-cols-[1fr_1.6fr] gap-2 text-sm [&_dt]:text-xs lg:row-span-2 lg:grid-cols-[1fr_1.6fr_1.7fr]">
                {row.timestamp && Date.now() - Date.parse(row.timestamp) > 36 * 3600000 &&
                  <div className="col-span-full font-semibold text-amber-800 dark:text-amber-300">Stale power reading · over 36 hours old</div>}
                <div><dt className="text-muted-foreground">Last output</dt><dd>{row.powerW === null ? "Unavailable" : `${(row.powerW / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} kW`}</dd></div>
                <div><dt className="text-muted-foreground">Last reading</dt><dd>{row.timestamp ? formatter.format(new Date(row.timestamp)) : "Unavailable"}</dd></div>
                <div className="col-span-full lg:col-span-1"><dt className="text-muted-foreground">Active faults</dt><dd>
                {row.faults?.length ? <ul className="space-y-2">{row.faults.map((fault, i) =>
                  <li key={i}>
                    <strong className="text-destructive">{fault.code}</strong>
                    {fault.lastConfirmedAt && <small className="block font-medium text-amber-800 dark:text-amber-300">Unconfirmed · Last confirmed {formatter.format(new Date(fault.lastConfirmedAt))}</small>}
                    {fault.openedAt && <small className="block">Opened {formatter.format(new Date(fault.openedAt))}</small>}
                    {fault.description && <span className="block">{fault.description}</span>}
                    <small className="block">{fault.lastReportedAt ? `Last reported ${formatter.format(new Date(fault.lastReportedAt))}` : "Report time unavailable"}</small>
                  </li>)}</ul> : <span>{row.faultsComplete ? "No active faults at last check" : row.faultCheckedAt ? "No confirmed faults in the partial report" : "Status unavailable"}</span>}
                {row.faults?.length && !row.faultsComplete ? <small className="block">Partial fault report</small> : null}
                {row.faultCheckedAt && <small className="block text-muted-foreground">Checked {formatter.format(new Date(row.faultCheckedAt))}</small>}
                </dd></div>
              </dl>
              <button className="min-h-11 justify-self-start text-left text-xs font-medium text-primary underline lg:min-h-6" aria-expanded={deviceId === row.deviceId}
                onClick={() => setDeviceId(deviceId === row.deviceId ? "" : row.deviceId)}>
                {deviceId === row.deviceId ? "Hide" : "View"} 24-hour history
              </button>
              {deviceId === row.deviceId && (
            <div className="col-span-full min-w-0">
              <h4 className="font-sans font-medium">{row.name} · 24 hours ending {row.timestamp ? formatter.format(new Date(row.timestamp)) : "at last reading"}</h4>
              {history.isLoading && <p role="status">Loading power history…</p>}
              {history.isError && <button onClick={() => history.refetch()}>Couldn’t load history. Retry</button>}
              {history.data?.length === 0 && <p>No readings in the last 24 hours.</p>}
              {!!history.data?.length && <ResponsiveContainer width="100%" height={180}>
                <LineChart data={history.data.map(row => ({ time: Date.parse(row.timestamp), kW: row.powerW / 1000 }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} tickFormatter={value => new Date(value).toLocaleTimeString([], { timeZone: site.timezone, hour: "2-digit", minute: "2-digit" })} />
                  <YAxis unit=" kW" />
                  <Tooltip labelFormatter={value => formatter.format(new Date(Number(value)))} />
                  <Line dataKey="kW" stroke="currentColor" dot isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>}
            </div>
          )}
            </article>
          ))}
        </div>
  );
}
