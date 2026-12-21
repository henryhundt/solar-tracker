import type { ReactNode } from "react";
import type { FieldErrors, UseFormRegister } from "react-hook-form";
import { z } from "zod";
import { insertSiteSchema } from "@shared/schema";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const US_TIMEZONES = [
  { value: "America/New_York", label: "Eastern Time" },
  { value: "America/Chicago", label: "Central Time" },
  { value: "America/Denver", label: "Mountain Time" },
  { value: "America/Phoenix", label: "Arizona (no daylight saving time)" },
  { value: "America/Los_Angeles", label: "Pacific Time" },
  { value: "America/Anchorage", label: "Alaska Time" },
  { value: "America/Adak", label: "Aleutian Islands Time" },
  { value: "Pacific/Honolulu", label: "Hawaii Time" },
  { value: "America/Puerto_Rico", label: "Atlantic Time (Puerto Rico / US Virgin Islands)" },
  { value: "Pacific/Guam", label: "Chamorro Time (Guam / Northern Mariana Islands)" },
  { value: "Pacific/Pago_Pago", label: "Samoa Time (American Samoa)" },
];

const capacity = z.number().finite().nonnegative("Capacity cannot be negative").nullable().optional();
export const formSchema = insertSiteSchema.extend({ acCapacityKw: capacity, dcCapacityKw: capacity });
export type FormValues = z.infer<typeof formSchema>;

export const sheetStyle = "flex w-full flex-col gap-0 bg-card p-0 sm:max-w-lg [overflow-wrap:anywhere] [&_input]:h-10 [&_button]:whitespace-normal";
export const footerStyle = "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t p-4 sm:px-6 [&_button]:min-h-10";
export const headerStyle = "shrink-0 px-4 pb-3 pr-16 pt-5 text-left sm:pl-6";

export function MonitoringProvider({ value, onChange, editing }: {
  value: string; onChange: (value: string) => void; editing?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor="monitoring-provider">Monitoring Provider</Label>
      <Select onValueChange={onChange} value={value}>
        <SelectTrigger id="monitoring-provider" data-testid={editing ? "select-edit-scraper-type" : "select-scraper-type"}>
          <SelectValue placeholder="Select provider" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="solaredge_api">SolarEdge (API)</SelectItem>
          <SelectItem value="solaredge_browser">SolarEdge (Browser)</SelectItem>
          <SelectItem value="sma_browser">SMA Sunny Portal (Browser)</SelectItem>
          <SelectItem value="egauge">eGauge</SelectItem>
          <SelectItem value="alsoenergy">Also Energy PowerTrack</SelectItem>
          {value === "mock" && <SelectItem value="mock">Mock</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  );
}

export function errorTab(errors: FieldErrors<FormValues>) {
  if (errors.name || errors.timezone || errors.dcCapacityKw || errors.acCapacityKw) return "Site details";
  return errors.notes ? "Notes" : "Connection";
}

export function SiteFields({ tab, setTab, register, errors, editing, archived, details, connection }: {
  tab: string; setTab: (tab: string) => void; register: UseFormRegister<FormValues>;
  errors: FieldErrors<FormValues>; editing?: boolean; archived?: boolean;
  details: ReactNode; connection: ReactNode;
}) {
  const prefix = editing ? "edit-" : "";
  const panels = {
    "Site details": (
      <>
        <div className="space-y-2">
          <Label htmlFor={prefix + "name"}>Site name</Label>
          <Input id={prefix + "name"} readOnly={archived} {...register("name")} data-testid={"input-" + prefix + "name"} />
          {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
        </div>
        <div className="grid grid-cols-2 gap-4">
          {(["dc", "ac"] as const).map(kind => {
            const field = kind === "dc" ? "dcCapacityKw" : "acCapacityKw";
            return (
              <div className="space-y-2" key={field}>
                <Label htmlFor={prefix + field}>{kind.toUpperCase()} capacity (kW)</Label>
                <Input id={prefix + field} type="number" min="0" step="any" readOnly={archived}
                  {...register(field, { setValueAs: value => value === "" || value == null ? null : Number(value) })}
                  data-testid={"input-" + prefix + kind + "-capacity-kw"} />
                {errors[field] && <p className="text-xs text-destructive">{errors[field]?.message}</p>}
              </div>
            );
          })}
        </div>
        {details}
      </>
    ),
    Connection: connection,
    Notes: (
      <div className="space-y-2">
        <Label htmlFor={prefix + "notes"}>System notes</Label>
        <Textarea id={prefix + "notes"} placeholder={archived ? "No notes" : "Equipment, access or service notes"}
          {...register("notes")} readOnly={archived} rows={8} data-testid={"input-" + prefix + "site-notes"} />
      </div>
    ),
  };
  return (
    <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
      <TabsList aria-label="Site settings" className="h-12 shrink-0 justify-start gap-4 rounded-none border-b bg-card px-4 py-0 sm:gap-6 sm:px-6">
        {Object.keys(panels).map(label => (
          <TabsTrigger key={label} value={label}
            className="h-full rounded-none border-b-2 border-transparent px-0 text-sm font-semibold data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {Object.entries(panels).map(([label, fields]) => (
        <TabsContent key={label} value={label} forceMount
          className="mt-0 flex-1 space-y-5 overflow-y-auto p-4 data-[state=inactive]:hidden sm:p-6">
          {fields}
        </TabsContent>
      ))}
    </Tabs>
  );
}
