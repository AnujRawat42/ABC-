import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export function Module({
  title,
  count,
  meta,
  span = 12,
  flush = false,
  id,
  children,
}: {
  title: string;
  count?: number;
  meta?: ReactNode;
  span?: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 12;
  flush?: boolean;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className={`module span-${span}`} id={id} aria-label={title}>
      <header className="module-head">
        <h2>
          {title}
          {count !== undefined && <span className="n">{count}</span>}
        </h2>
        {meta && <div className="meta">{meta}</div>}
      </header>
      <div className={flush ? "module-body flush" : "module-body"}>{children}</div>
    </section>
  );
}

export function PageHead({ title, sub, back, children }: { title: string; sub?: ReactNode; back?: { href: string; label: string }; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {back && (
          <a className="crumb" href={back.href}>
            <ChevronLeft size={14} aria-hidden /> {back.label}
          </a>
        )}
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export function ViewAll({ href, label = "View all" }: { href: string; label?: string }) {
  return (
    <a href={href}>
      {label} <ChevronRight size={14} aria-hidden />
    </a>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export const favourText = (balance: number) =>
  balance > 0 ? `owes us ${balance}` : balance < 0 ? `we owe ${-balance}` : "even";

const STAGE_TAG: Record<string, string> = {
  DRAFTED: "tag-gray",
  REQUESTED: "",
  NEGOTIATING: "tag-warn",
  AGREED: "tag-red-line",
  PENDING_PARTNER_PLACEMENT: "tag-warn",
  PENDING_OUR_PLACEMENT: "tag-red",
  LIVE: "tag-ok",
  DECLINED: "tag-gray",
  NO_RESPONSE: "tag-gray",
  LINK_LOST: "tag-ink",
};

export const label = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, " ");

export function StageTag({ stage }: { stage: string }) {
  return <span className={`tag ${STAGE_TAG[stage] ?? ""}`}>{label(stage)}</span>;
}

// What a chain task asks of a person; shared by /tasks and the chain page.
export function chainTaskText(type: string, payload: unknown): string {
  const p = payload as { reason?: string; domain?: string; fee?: number | null; margin?: number | null; floor?: number; asked?: string };
  switch (type) {
    case "CHAIN_PAYMENT":
      return `Send ${p.domain} our invoice details and pay ${p.fee === null ? "the agreed fee" : `$${p.fee}`}.`;
    case "CHAIN_GUIDELINES":
      return `${p.domain} sells with its own guidelines. Check them before paying.`;
    case "CHAIN_FEE":
      return p.reason ?? (p.fee === null ? `${p.domain} has no known fee. Agree one first.` : `${p.domain} charges $${p.fee}: margin $${p.margin}, below the $${p.floor} floor.`);
    case "CHAIN_DROP":
      return `${p.domain} dropped out and no fallback is left (${p.reason}). Rebuild from B, or drop B.`;
    default:
      return p.reason ?? "";
  }
}
