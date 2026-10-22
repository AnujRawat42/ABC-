import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { createCampaign } from "@/campaigns/campaigns";
import { withTenant } from "@/db";
import { emailThreads, inventorySites, placements } from "@/db/schema";
import { stageLabel, syncPlacementLabels } from "@/gmail/labels";
import { fakeGmail } from "./fake-gmail";
import { seedTenant } from "./seed";

async function setup() {
  const tenant = await seedTenant();
  const campaignId = await createCampaign(
    tenant.tenantId,
    {
      clientName: "Pollo AI",
      clientWebsite: `https://${randomUUID()}.ai`,
      name: "Labels",
      partners: [],
    },
  );
  const gmailThreadId = `t-${randomUUID()}`;
  const placementId = await withTenant(tenant.tenantId, async (tx) => {
    const [site] = await tx
      .insert(inventorySites)
      .values({ tenantId: tenant.tenantId, domain: "alpha.com", dr: 1, traffic: 1, region: "US", rawIndustry: "", niches: ["AI"] })
      .returning();
    const [t] = await tx
      .insert(emailThreads)
      .values({ tenantId: tenant.tenantId, inboxId: tenant.inboxId, gmailThreadId, subject: "s", lastMessageAt: new Date() })
      .returning();
    const [p] = await tx
      .insert(placements)
      .values({ tenantId: tenant.tenantId, campaignId, siteId: site!.id, threadId: t!.id, outreachType: "SWAP_OFFER", stage: "REQUESTED", anchorText: "a", backlinkUrl: "b" })
      .returning();
    return p!.id;
  });
  return { tenant, gmailThreadId, placementId };
}

describe("syncPlacementLabels", () => {
  test("labels the thread with its stage, swaps the label when the stage changes, and skips unchanged placements", async () => {
    const { tenant, gmailThreadId, placementId } = await setup();
    const fake = fakeGmail();
    const labelsOnThread = () => [...(fake.mailbox.threadLabels.get(gmailThreadId) ?? [])].map((id) => fake.mailbox.labels.find((l) => l.id === id)!.name);

    await syncPlacementLabels(fake.factory);
    const first = labelsOnThread();

    await withTenant(tenant.tenantId, (tx) => tx.update(placements).set({ stage: "LIVE" }).where(eq(placements.id, placementId)));
    await syncPlacementLabels(fake.factory);
    const second = labelsOnThread();

    fake.mailbox.threadLabels.delete(gmailThreadId);
    await syncPlacementLabels(fake.factory);

    const [p] = await withTenant(tenant.tenantId, (tx) => tx.select({ labeledStage: placements.labeledStage }).from(placements).where(eq(placements.id, placementId)));
    expect({ first, second, untouched: fake.mailbox.threadLabels.has(gmailThreadId), labeledStage: p!.labeledStage }).toEqual({
      first: ["Tren/Requested"],
      second: ["Tren/Live"],
      untouched: false,
      labeledStage: "LIVE",
    });
  });

  test("names labels after the stage", () => {
    expect(stageLabel("PENDING_OUR_PLACEMENT")).toBe("Tren/Pending our placement");
  });
});
