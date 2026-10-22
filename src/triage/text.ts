// Lines where the new content of a reply ends: quoted history, forwarded originals, signatures.
const CUT = [
  /^On .+wrote:\s*$/m,
  /^>/m,
  /^-{2,}\s*Original Message\s*-{2,}/im,
  /^From: .+\n(Sent|Date): /m,
  /^-- ?$/m,
];

// Jev loses accuracy on irrelevant text, so only the new part of each message is sent.
export function stripQuoted(body: string): string {
  const cut = Math.min(...CUT.map((re) => body.search(re)).filter((i) => i >= 0), body.length);
  return body.slice(0, cut).trim();
}

const PRICE = /\$\s?(\d[\d,]*(?:\.\d+)?)|\busd\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:usd|dollars)\b/gi;

// Jev picks among these; it does not extract numbers itself.
export function priceCandidates(text: string): string[] {
  const amounts = [...text.matchAll(PRICE)].map((m) => `$${(m[1] ?? m[2] ?? m[3])!.replace(/,/g, "")}`);
  return [...new Set(amounts)];
}

const URL = /https?:\/\/[^\s<>()"']+/g;

export function urlCandidates(text: string): string[] {
  return [...new Set((text.match(URL) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")))];
}

// ponytail: fixed free-mail list; extend when a partner's real domain hides behind another provider.
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "aol.com", "proton.me", "protonmail.com"]);
const MAX_DOMAINS = 15;

// Websites the partner might own: their sender domain, then hosts they link to that we didn't offer. Jev picks one (or none).
export function domainCandidates(partnerMessages: { fromEmail: string; text: string }[], ownDomains: string[], offered: string[] = []): string[] {
  const senders = partnerMessages.map((m) => m.fromEmail.split("@")[1] ?? "");
  const linked = partnerMessages.flatMap((m) => urlCandidates(m.text)).map((u) => {
    try {
      return new globalThis.URL(u).hostname;
    } catch {
      return "";
    }
  });
  const skip = new Set([...FREE_MAIL, ...ownDomains, ""]);
  const clean = (ds: string[]) => ds.map((d) => d.toLowerCase().replace(/^www\./, "")).filter((d) => !skip.has(d));
  const ours = new Set(offered);
  const domains = [...clean(senders), ...clean(linked).filter((d) => !ours.has(d))];
  return [...new Set(domains)].slice(0, MAX_DOMAINS);
}

const BOUNCE_SENDER = /^(mailer-daemon|mail-daemon|maildaemon|postmaster)@/i;
const BOUNCE_SUBJECT = /^(undeliver|delivery status notification|mail delivery (failed|subsystem)|returned mail|failure notice)/i;

// A delivery failure is decided here, not by Jev: the address is bad and someone needs another contact.
export function isBounce(m: { fromEmail: string; subject: string }): boolean {
  return BOUNCE_SENDER.test(m.fromEmail) || BOUNCE_SUBJECT.test(m.subject);
}

const BARE_DOMAIN = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\b/gi;

// Every domain written in a message, bare or in a link: in our own mail these are the sites we offered.
export function mentionedDomains(text: string): string[] {
  return [...new Set((text.match(BARE_DOMAIN) ?? []).map((d) => d.toLowerCase().replace(/^www\./, "")))];
}

const SUBJECT_BRAND = [
  /(?:request|collaboration|opportunity|exchange|partnership|placement)\s+(?:for|with|on)\s+(.+)/i,
  /^(?:re:\s*)*(.+?)\s+[x×]\s+scalelinks/i,
  /boost\s+(.+?)['’]s\s+authority/i,
];

// The partner's name as our outreach subject writes it: "… Request for ProProfs!", "GrowthScribe X Scalelinks".
export function subjectBrand(subject: string): string | undefined {
  const raw = SUBJECT_BRAND.map((re) => subject.match(re)?.[1]).find(Boolean);
  const brand = raw?.split(/\s*[(:!?|]|\s+-\s+/)[0]!.trim().replace(/[.,]+$/, "");
  return brand || undefined;
}

const nameKey = (s: string) => s.toLowerCase().replace(/^www\./, "").replace(/[^a-z0-9]/g, "");

// Code matches the brand to a candidate domain; an unclear match is left to Jev.
export function brandDomain(brand: string, domains: string[]): string | undefined {
  const key = nameKey(brand.toLowerCase().replace(/\.[a-z]{2,}(\.[a-z]{2})?$/, ""));
  if (key.length < 2) return undefined;
  const labelOf = (d: string) => nameKey(d.replace(/^www\./, "").split(".")[0]!);
  const exact = domains.filter((d) => labelOf(d) === key);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const prefix = domains.filter((d) => {
    const label = labelOf(d);
    return Math.min(label.length, key.length) >= 4 && (label.startsWith(key) || key.startsWith(label));
  });
  return prefix.length === 1 ? prefix[0] : undefined;
}
