export type DayRange = { day: string; from: Date; to: Date };

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ponytail: days follow the server's time zone; store a tenant time zone if the team spans zones.
export function dayRange(param: string | undefined, now: Date): DayRange | null {
  let from: Date;
  if (param === "today" || param === "yesterday") {
    from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (param === "yesterday" ? 1 : 0));
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(param ?? "");
    if (!m) return null;
    from = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (dayKey(from) !== param) return null;
  }
  return { day: dayKey(from), from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1) };
}
