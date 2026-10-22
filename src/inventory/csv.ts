export type InventoryRow = {
  domain: string;
  dr: number;
  da: number | null;
  traffic: number;
  region: string;
  rawIndustry: string;
  favourCount: number;
};
export type RowError = { line: number; message: string };

// CSV (RFC 4180 quoting) or tab-separated text pasted from Google Sheets.
export function parseTable(text: string): string[][] {
  const delimiter = (text.split("\n")[0] ?? "").includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) row.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field), (field = "");
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export function normalizeDomain(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .split(/[/?#]/)[0]!
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return DOMAIN.test(host) ? host : null;
}

const HEADERS = {
  domain: ["domain", "domains", "website", "site", "url"],
  dr: ["dr", "domainrating", "ahrefsdr"],
  da: ["da", "domainauthority", "mozda"],
  traffic: ["traffic", "monthlytraffic", "dailytraffic", "organictraffic"],
  region: ["region", "country", "geo", "location"],
  industry: ["industry", "niche", "niches", "category", "categories"],
  hasFavour: ["hasfavour", "hasfavor", "favour", "favor"],
  favourCount: ["favourcount", "favorcount", "favours", "favors", "numberoffavours"],
} as const;
const REQUIRED = ["domain", "dr", "traffic", "region", "industry"] as const;

// "12,400" -> 12400, "1.2K" -> 1200, "2M" -> 2000000
function parseCount(raw: string): number | null {
  const m = raw.replace(/[,\s]/g, "").match(/^(\d+(?:\.\d+)?)([km]?)$/i);
  if (!m) return null;
  const multiplier = { "": 1, k: 1e3, m: 1e6 }[m[2]!.toLowerCase() as "" | "k" | "m"];
  return Math.round(Number(m[1]) * multiplier);
}

export function mapInventoryRows(table: string[][]): { rows: InventoryRow[]; errors: RowError[] } {
  const [header = [], ...body] = table;
  const normalized = header.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const col = Object.fromEntries(
    Object.entries(HEADERS).map(([key, names]) => [key, normalized.findIndex((h) => (names as readonly string[]).includes(h))]),
  ) as Record<keyof typeof HEADERS, number>;

  const missing = REQUIRED.filter((key) => col[key] < 0);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing required columns: ${missing.join(", ")}` }] };

  const rows: InventoryRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();

  body.forEach((cells, i) => {
    const line = i + 2;
    const cell = (key: keyof typeof HEADERS) => (col[key] >= 0 ? (cells[col[key]] ?? "").trim() : "");

    const domain = normalizeDomain(cell("domain"));
    if (!domain) return errors.push({ line, message: `Invalid domain "${cell("domain")}"` });
    if (seen.has(domain)) return errors.push({ line, message: `Duplicate domain ${domain}` });

    const dr = parseCount(cell("dr"));
    if (dr === null || dr > 100) return errors.push({ line, message: `Invalid DR "${cell("dr")}"` });
    const da = cell("da") ? parseCount(cell("da")) : null;
    if (cell("da") && (da === null || da > 100)) return errors.push({ line, message: `Invalid DA "${cell("da")}"` });
    const traffic = parseCount(cell("traffic"));
    if (traffic === null) return errors.push({ line, message: `Invalid traffic "${cell("traffic")}"` });

    const hasFavour = /^(y|yes|true|1)$/i.test(cell("hasFavour"));
    const count = parseCount(cell("favourCount"));

    seen.add(domain);
    rows.push({
      domain,
      dr,
      da,
      traffic,
      region: cell("region"),
      rawIndustry: cell("industry"),
      favourCount: hasFavour ? count || 1 : 0,
    });
  });

  return { rows, errors };
}

export type BacklinkRow = { domain: string; liveUrl: string; backlinkUrl: string; anchorText: string; liveAt?: Date };

const BACKLINK_HEADERS = {
  domain: ["partnereddomain", "parterneddomain", "partnerdomain", "partner", "domain"],
  blog: ["blog", "blogurl", "bloglink", "liveurl", "livelink", "page"],
  anchor: ["anchoredtext", "anchortext", "anchor"],
  target: ["targeturl", "target", "backlink", "backlinkurl", "clienturl"],
  status: ["status"],
} as const;

// A pasted "site.com/post" with no scheme gets https://.
const httpUrl = (raw: string) => {
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return /^https?:$/.test(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
};

// The agency's existing sheet of backlinks. Every row with usable URLs is imported whatever its status; the hourly link check decides if it is live.
export function mapBacklinkRows(table: string[][]): { rows: BacklinkRow[]; errors: RowError[] } {
  const [header = [], ...body] = table;
  const normalized = header.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const col = Object.fromEntries(
    Object.entries(BACKLINK_HEADERS).map(([key, names]) => [key, normalized.findIndex((h) => (names as readonly string[]).includes(h))]),
  ) as Record<keyof typeof BACKLINK_HEADERS, number>;
  const missing = (["blog", "target"] as const).filter((key) => col[key] < 0);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing required columns: ${missing.join(", ")}` }] };

  const rows: BacklinkRow[] = [];
  const errors: RowError[] = [];
  body.forEach((cells, i) => {
    const line = i + 2;
    const cell = (key: keyof typeof BACKLINK_HEADERS) => (col[key] >= 0 ? (cells[col[key]] ?? "").trim() : "");

    const who = ` (${cell("domain") || cell("blog")})`;
    const liveUrl = httpUrl(cell("blog"));
    if (!liveUrl) return errors.push({ line, message: `Invalid blog URL "${cell("blog")}"${who}` });
    const backlinkUrl = httpUrl(cell("target"));
    if (!backlinkUrl) return errors.push({ line, message: `Invalid target URL "${cell("target")}"${who}` });
    const domain = normalizeDomain(cell("domain") || liveUrl);
    if (!domain) return errors.push({ line, message: `Invalid domain "${cell("domain")}"${who}` });

    rows.push({ domain, liveUrl, backlinkUrl, anchorText: cell("anchor") });
  });
  return { rows, errors };
}

export type PaidRow = { domain: string; fee: number };

const PAID_HEADERS = {
  domain: ["domain", "domains", "website", "site", "url"],
  fee: ["fee", "price", "cost", "insertionfee", "fees"],
} as const;

// The agency's list of domains that sell link insertions, with what they charge us.
export function mapPaidRows(table: string[][]): { rows: PaidRow[]; errors: RowError[] } {
  const [header = [], ...body] = table;
  const normalized = header.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const col = Object.fromEntries(
    Object.entries(PAID_HEADERS).map(([key, names]) => [key, normalized.findIndex((h) => (names as readonly string[]).includes(h))]),
  ) as Record<keyof typeof PAID_HEADERS, number>;
  const missing = (["domain", "fee"] as const).filter((key) => col[key] < 0);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing required columns: ${missing.join(", ")}` }] };

  const rows: PaidRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  body.forEach((cells, i) => {
    const line = i + 2;
    const cell = (key: keyof typeof PAID_HEADERS) => (cells[col[key]] ?? "").trim();

    const domain = normalizeDomain(cell("domain"));
    if (!domain) return errors.push({ line, message: `Invalid domain "${cell("domain")}"` });
    if (seen.has(domain)) return errors.push({ line, message: `Duplicate domain ${domain}` });
    const fee = parseCount(cell("fee").replace(/^\$/, ""));
    if (fee === null) return errors.push({ line, message: `Invalid fee "${cell("fee")}" (${domain})` });

    seen.add(domain);
    rows.push({ domain, fee });
  });
  return { rows, errors };
}
