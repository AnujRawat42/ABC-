"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { emailThreads, favorEntries, inventorySites, siteContacts, siteThreads } from "@/db/schema";
import { mapBacklinkRows, mapInventoryRows, mapPaidRows, parseTable, type RowError } from "@/inventory/csv";
import { importBacklinks, importInventory, importPaidList } from "@/inventory/import";
import { NICHES } from "@/inventory/niches";
import type { InsertionPolicy } from "@/inventory/policy";

export type ImportState = { message: string; errors: RowError[] } | null;

const sheetText = async (form: FormData) => {
  const file = form.get("file");
  return file instanceof File && file.size > 0 ? file.text() : String(form.get("text") ?? "");
};

export async function importInventoryAction(_: ImportState, form: FormData): Promise<ImportState> {
  const member = await requireMember();
  const { rows, errors } = mapInventoryRows(parseTable(await sheetText(form)));
  const { created, updated } = rows.length ? await importInventory(member.tenantId, rows) : { created: 0, updated: 0 };
  revalidatePath("/inventory");
  return { message: `${created} added, ${updated} updated. Thread discovery runs in the background.`, errors };
}

export async function importPaidListAction(_: ImportState, form: FormData): Promise<ImportState> {
  const member = await requireMember();
  const { rows, errors } = mapPaidRows(parseTable(await sheetText(form)));
  const { saved } = rows.length ? await importPaidList(member.tenantId, rows) : { saved: 0 };
  revalidatePath("/inventory");
  return { message: `${saved} domain${saved === 1 ? "" : "s"} marked as selling paid insertions.`, errors };
}

export async function importBacklinksAction(_: ImportState, form: FormData): Promise<ImportState> {
  const member = await requireMember();
  const { rows, errors } = mapBacklinkRows(parseTable(await sheetText(form)));
  const { added } = await importBacklinks(member.tenantId, rows);
  revalidatePath("/placements");
  const total = rows.length + errors.length;
  const duplicates = rows.length - added;
  return {
    message: `${total} rows: ${added} added, ${duplicates} duplicate${duplicates === 1 ? "" : "s"} (same blog page and target URL already tracked), ${errors.length} could not be imported (listed below). Tren checks added links every hour.`,
    errors,
  };
}

export async function addLiveLinkAction(_: ImportState, form: FormData): Promise<ImportState> {
  const member = await requireMember();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const { rows, errors } = mapBacklinkRows([
    ["domain", "blog", "anchor", "target"],
    [field("domain"), field("blog"), field("anchor"), field("target")],
  ]);
  if (errors.length) return { message: "Link not added.", errors: errors.map((e) => ({ ...e, line: 1 })) };
  const liveAt = field("liveAt") ? new Date(field("liveAt")) : new Date();
  const { added } = await importBacklinks(member.tenantId, rows.map((r) => ({ ...r, liveAt })));
  revalidatePath("/live-links");
  revalidatePath("/placements");
  return { message: added ? "Link added. Tren checks it every hour." : "Already tracked: this blog page and target URL are on the list.", errors: [] };
}

const sitePath = (siteId: string) => `/inventory/${siteId}`;

export async function setPrimaryThread(siteId: string, threadId: string) {
  const member = await requireMember();
  await withTenant(member.tenantId, async (tx) => {
    await tx.update(siteThreads).set({ isPrimary: false }).where(eq(siteThreads.siteId, siteId));
    await tx
      .update(siteThreads)
      .set({ isPrimary: true })
      .where(and(eq(siteThreads.siteId, siteId), eq(siteThreads.threadId, threadId)));
    await tx.update(inventorySites).set({ threadNeedsReview: false }).where(eq(inventorySites.id, siteId));
  });
  revalidatePath(sitePath(siteId));
}

export async function setThreadInUse(siteId: string, threadId: string, inUse: boolean) {
  const member = await requireMember();
  await withTenant(member.tenantId, async (tx) => {
    await tx.update(emailThreads).set({ tracked: inUse }).where(eq(emailThreads.id, threadId));
    if (!inUse) await tx.update(siteThreads).set({ isPrimary: false }).where(eq(siteThreads.threadId, threadId));
  });
  revalidatePath(sitePath(siteId));
}

export async function addContact(siteId: string, form: FormData) {
  const member = await requireMember();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
  await withTenant(member.tenantId, (tx) =>
    tx.insert(siteContacts).values({ tenantId: member.tenantId, siteId, email, source: "MANUAL" }).onConflictDoNothing(),
  );
  revalidatePath(sitePath(siteId));
}

export async function removeContact(siteId: string, contactId: string) {
  const member = await requireMember();
  await withTenant(member.tenantId, (tx) => tx.delete(siteContacts).where(eq(siteContacts.id, contactId)));
  revalidatePath(sitePath(siteId));
}

export async function addFavorAdjustment(siteId: string, form: FormData) {
  const member = await requireMember();
  const delta = Number(form.get("delta"));
  if (!Number.isInteger(delta) || delta === 0) return;
  await withTenant(member.tenantId, (tx) =>
    tx.insert(favorEntries).values({
      tenantId: member.tenantId,
      siteId,
      delta,
      source: "ADJUSTMENT",
      note: String(form.get("note") ?? "").trim() || null,
      createdById: member.userId,
    }),
  );
  revalidatePath(sitePath(siteId));
}

export async function setNiches(siteId: string, form: FormData) {
  const member = await requireMember();
  const niches = form.getAll("niche").map(String).filter((n) => (NICHES as readonly string[]).includes(n));
  await withTenant(member.tenantId, (tx) =>
    tx.update(inventorySites).set({ niches, nicheNeedsReview: false }).where(eq(inventorySites.id, siteId)),
  );
  revalidatePath(sitePath(siteId));
}

const POLICIES: InsertionPolicy[] = ["UNKNOWN", "SELLS_ONLY", "HYBRID", "SWAPS_ONLY"];

// A person's setting is final: triage stops overwriting it.
export async function setInsertionPolicy(siteId: string, form: FormData) {
  const member = await requireMember();
  const policy = POLICIES.find((p) => p === form.get("policy")) ?? "UNKNOWN";
  const fee = Number(form.get("fee"));
  await withTenant(member.tenantId, (tx) =>
    tx
      .update(inventorySites)
      .set({
        insertionPolicy: policy,
        insertionFee: form.get("fee") !== "" && Number.isInteger(fee) && fee >= 0 ? fee : null,
        policySource: "manual",
        policyNeedsReview: false,
      })
      .where(eq(inventorySites.id, siteId)),
  );
  revalidatePath(sitePath(siteId));
  revalidatePath("/inventory");
}

export async function rediscover(siteId: string) {
  const member = await requireMember();
  await withTenant(member.tenantId, (tx) =>
    tx.update(inventorySites).set({ discoveryState: "PENDING" }).where(eq(inventorySites.id, siteId)),
  );
  revalidatePath(sitePath(siteId));
}
