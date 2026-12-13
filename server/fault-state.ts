import type { InverterFaultSnapshot, StoredFault } from "@shared/inverters";

export function mergeFaults(old: StoredFault[], previousCheck: string, next: InverterFaultSnapshot): StoredFault[] {
  const active: StoredFault[] = next.faults.map(fault => ({ ...fault }));
  if (next.complete) return active;
  const accounted = new Set([...active.map(f => f.code), ...(next.resolvedCodes ?? [])]);
  for (const fault of old) {
    if (!accounted.has(fault.code)) {
      active.push({ ...fault, lastConfirmedAt: fault.lastConfirmedAt ?? previousCheck,
        unconfirmedSince: fault.unconfirmedSince ?? next.checkedAt });
    }
  }
  return active;
}
