export function isUsableUrl(url: string) {
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) && !!parsed.host;
  } catch {
    return false;
  }
}

export function formatScraperLabel(scraperType: string) {
  const labels: Record<string, string> = {
    alsoenergy: "AlsoEnergy",
    sma_browser: "SMA Sunny Portal",
    egauge: "eGauge",
    mock: "Mock",
    solaredge_api: "SolarEdge API",
    solaredge_browser: "SolarEdge Browser",
  };

  return labels[scraperType] ?? scraperType
    .replace(/_/g, " ")
    .replace(/\bapi\b/gi, "API")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}
