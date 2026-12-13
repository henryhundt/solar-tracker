export function parseLocalTimeInTimeZone(value: string, timeZone: string, occurrence: "first" | "last" = "first"): Date | null {
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, second = "00"] = match;
  const utcGuess = new Date(Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  ));

  // Offsets on either side of a transition give both possible instants in
  // a fold. A spring gap (or an invalid calendar date) has no round trip.
  const target = value.length === 16 ? value + ":00" : value;
  const offsets = new Set([ -86400000, 86400000 ].map(delta =>
    getTimeZoneOffsetMs(new Date(utcGuess.getTime() + delta), timeZone)));
  const choices = Array.from(offsets).map(offset => new Date(utcGuess.getTime() - offset))
    .filter(date => formatLocalTimeInTimeZone(date, timeZone) === target)
    .sort((a, b) => a.getTime() - b.getTime());
  return choices.at(occurrence === "first" ? 0 : -1) ?? null;
}

export function formatLocalTimeInTimeZone(date: Date, timeZone: string): string {
  return formatDateTimeParts(getDateTimeParts(date, timeZone));
}

export function localDay(date: Date, zone: string, shift = 0): string {
  const day = formatLocalTimeInTimeZone(date, zone).slice(0, 10);
  return new Date(Date.parse(day) + shift * 86400000).toISOString().slice(0, 10);
}

export function localNoon(day: string, zone: string): Date {
  const result = parseLocalTimeInTimeZone(day + "T12:00:00", zone);
  if (!result) throw new Error("Invalid provider date");
  return result;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function getDateTimeParts(date: Date, timeZone: string): Record<string, string> {
  const formatter = formatters.get(timeZone) ?? new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  formatters.set(timeZone, formatter);
  const parts = formatter.formatToParts(date);
  const result: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      result[part.type] = part.value;
    }
  }

  return result;
}

export function formatDateTimeParts(
  parts: Record<string, string>,
  overrides?: Partial<Record<"hour" | "minute" | "second", string>>
): string {
  return `${parts.year}-${parts.month}-${parts.day}T${overrides?.hour ?? parts.hour}:${overrides?.minute ?? parts.minute}:${overrides?.second ?? parts.second}`;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = getDateTimeParts(date, timeZone);
  const utcEquivalent = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );

  return utcEquivalent - date.getTime();
}
