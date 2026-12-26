type Region = { regionCode: string; pageViews: number };
type Country = { countryCode: string; pageViews: number; topRegions?: Region[] };

export type TrafficStats = {
  pageViews: number;
  visitors: number;
  topCountries?: Country[];
};

export const countryLimit = 10;
const regionLimit = 5;

export function isCountryCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{2}$/.test(value) && value !== "XX" && value !== "ZZ";
}

export function isRegionCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9]{1,3}$/.test(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseTopRegions(payload: unknown): Region[] | undefined {
  if (!Array.isArray(payload) || payload.length > regionLimit) return undefined;
  const regions: Region[] = [];
  const seen = new Set<string>();
  for (const entry of payload) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const { regionCode, pageViews } = entry as Record<string, unknown>;
    if (!isRegionCode(regionCode) || seen.has(regionCode) || !isCount(pageViews) || !pageViews) return undefined;
    seen.add(regionCode);
    regions.push({ regionCode, pageViews });
  }
  return regions;
}

function parseTopCountries(payload: unknown): Country[] | undefined {
  if (!Array.isArray(payload) || payload.length > countryLimit) return undefined;
  const countries: Country[] = [];
  const seen = new Set<string>();
  for (const entry of payload) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const { countryCode, pageViews, topRegions } = entry as Record<string, unknown>;
    if (!isCountryCode(countryCode) || seen.has(countryCode) || !isCount(pageViews) || !pageViews) return undefined;
    seen.add(countryCode);
    const regions = parseTopRegions(topRegions);
    countries.push(regions ? { countryCode, pageViews, topRegions: regions } : { countryCode, pageViews });
  }
  return countries;
}

/** Keep totals available when an optional ranking is missing or malformed. */
export function parseTrafficStats(payload: unknown): TrafficStats | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const { pageViews, visitors, topCountries } = payload as Record<string, unknown>;
  if (!isCount(pageViews) || !isCount(visitors)) return null;
  const countries = parseTopCountries(topCountries);
  return countries ? { pageViews, visitors, topCountries: countries } : { pageViews, visitors };
}
