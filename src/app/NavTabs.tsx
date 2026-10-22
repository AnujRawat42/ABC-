"use client";

import { BadgeCheck, BookOpenCheck, Globe, Inbox, LayoutGrid, Link2, ListChecks, Mail, Target } from "lucide-react";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/", label: "Desk", icon: LayoutGrid },
  { href: "/inbox", label: "Inbox", icon: Inbox, countKey: "needsReply" },
  { href: "/campaigns", label: "Campaigns", icon: Target },
  { href: "/placements", label: "Placements", icon: Link2, countKey: "lostLinks" },
  { href: "/live-links", label: "Live links", icon: BadgeCheck, countKey: "lostLinks" },
  { href: "/tasks", label: "Tasks", icon: ListChecks, countKey: "tasks" },
  { href: "/inventory", label: "Inventory", icon: Globe },
  { href: "/ledgers", label: "Ledgers", icon: BookOpenCheck },
  { href: "/inboxes", label: "Connected inboxes", icon: Mail },
] as const;

export function NavTabs({ counts }: { counts: { needsReply: number; tasks: number; lostLinks: number } }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
  return (
    <nav className="tabs" aria-label="Main">
      {TABS.map((t) => {
        const n = "countKey" in t ? counts[t.countKey] : 0;
        return (
          <a key={t.href} href={t.href} aria-current={active(t.href) ? "page" : undefined}>
            <t.icon aria-hidden />
            {t.label}
            {n > 0 && <span className="count" aria-label={`${n} waiting`}>{n}</span>}
          </a>
        );
      })}
    </nav>
  );
}
