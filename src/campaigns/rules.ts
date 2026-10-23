import { normalizeDomain } from "@/inventory/csv";


export type Stage =
  | "DRAFTED"
  | "REQUESTED"
  | "NEGOTIATING"
  | "AGREED"
  | "PENDING_PARTNER_PLACEMENT"
  | "PENDING_OUR_PLACEMENT"
  | "LIVE"
  | "DECLINED"
  | "NO_RESPONSE"
  | "LINK_LOST";

export type PlacementUpdate = {
  stage?: Stage;
  dealType?: "CASH" | "SWAP" | "FAVOR";
  partnerCost?: number;
  swapSiteId?: string;
  liveUrl?: string;
};

export const SINGLE_ABC = "Single ABC";

// "xyz.com" and "https://xyz.com/" are the same client site; keep the scheme + host only.
export function normalizeWebsite(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const url = URL.canParse(text) && /^https?:\/\//i.test(text) ? new URL(text) : URL.canParse(`https://${text}`) ? new URL(`https://${text}`) : null;
  return url?.hostname.includes(".") ? url.origin : null;
}

export const placementProfit = (p: { pricePerLink: number | null; partnerCost: number; swapCost: number }) => (p.pricePerLink ?? 0) - p.partnerCost - p.swapCost;

// The campaign form's B rows: one domain each. Price and link are set later on each canvas.
export function readPartners(domains: string[]): { partners: string[]; errors: string[] } {
  const partners: string[] = [];
  const errors: string[] = [];
  for (const raw of domains) {
    if (!raw.trim()) continue;
    const domain = normalizeDomain(raw);
    if (!domain) errors.push(`"${raw.trim()}" is not a domain`);
    else if (partners.includes(domain)) errors.push(`${domain} is listed twice`);
    else partners.push(domain);
  }
  return { partners, errors };
}
