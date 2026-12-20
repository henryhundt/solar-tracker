import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { windowDays, type productionSummary } from "@/lib/portfolio";

type Summary = ReturnType<typeof productionSummary>;

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function ProductionTrendChart({ data, siteId }: { data: Summary; siteId?: number }) {
  const { total, change, chart, peak, average, reporting, days } = data;
  const large = !siteId && total >= 10_000_000;
  const unit = large ? "MWh" : "kWh";
  const energy = (wh: number) => number.format(wh / (large ? 1_000_000 : 1000));
  const scope = siteId ? "Site" : "Portfolio";
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-sans text-base font-semibold tracking-tight sm:text-lg">{scope} production</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Last {windowDays} days
            {!siteId && <span className="hidden min-[390px]:inline"> · {reporting} reporting {reporting === 1 ? "site" : "sites"}</span>}
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="min-h-10 rounded-lg sm:min-h-9 sm:text-sm">
          <a href={siteId ? "/api/readings/export?siteId=" + siteId : "/api/readings/export"}
            aria-label={"Export CSV for " + (siteId ? "this site" : "all sites") + " (all readings)"}>
            <Download /> Export CSV
          </a>
        </Button>
      </div>
      {!days || average === null || peak.wh === null ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No production readings in the last {windowDays} days.</p>
      ) : (
        <div className="mt-4 grid items-center gap-4 tabular-nums lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-8">
          <div className="flex flex-wrap items-center justify-between gap-3 lg:block">
            <div>
              <p className="text-3xl font-semibold tracking-tight sm:text-4xl">
                {energy(total)} <span className="text-base font-medium tracking-normal text-muted-foreground">{unit}</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {change === null ? "No prior comparison" : <>
                  <strong className={change >= 0 ? "text-emerald-700" : "text-foreground"}>
                    {change > 0 ? "+" : ""}{number.format(change)}%
                  </strong> vs. prior {windowDays} days
                </>}
              </p>
            </div>
            <dl className="flex flex-wrap gap-4 text-sm lg:mt-4">
              <div>
                <dt className="text-xs text-muted-foreground">Avg. · {days} {days === 1 ? "day" : "days"}</dt>
                <dd className="font-medium">{energy(average)} {unit}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Peak · {peak.label}</dt>
                <dd className="font-medium">{energy(peak.wh)} {unit}</dd>
              </div>
            </dl>
          </div>
          <div className="h-40 min-w-0 text-xs" aria-label={"Daily production in " + unit}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 10, right: 5, bottom: 0, left: 0 }} accessibilityLayer>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tickMargin={8} minTickGap={24}
                  interval="preserveStartEnd" tick={{ fill: "hsl(var(--muted-foreground))" }} />
                <YAxis width={48} axisLine={false} tickLine={false} tickCount={4} tickFormatter={energy}
                  tick={{ fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip filterNull={false} cursor={{ fill: "hsl(var(--muted))" }}
                  content={({active, label, payload}) => {
                    const value = payload?.[0]?.value;
                    return active && <div className="rounded-lg border bg-card px-3 py-2 shadow">
                      {label} · {typeof value === "number" ? number.format(value / 1000) + " kWh" : "No data"}
                    </div>;
                  }} />
                <Bar dataKey="wh" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                  {chart.map(day => <Cell key={day.date} fill={day === peak ? "#efaa21" : "#457690"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </section>
  );
}
