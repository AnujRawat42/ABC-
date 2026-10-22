import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { joinTenantByDomain } from "@/auth/join-tenant";

const newDomain = () => `${randomUUID()}.test`;

describe("joinTenantByDomain", () => {
  test("first user of a Workspace domain owns a new tenant; later users join it as members", async () => {
    const hd = newDomain();

    const owner = await joinTenantByDomain({ email: `a@${hd}`, name: "A", hd });
    const member = await joinTenantByDomain({ email: `b@${hd}`, name: "B", hd });
    const ownerAgain = await joinTenantByDomain({ email: `a@${hd}`, name: "A", hd });

    expect({ owner, member, ownerAgain }).toEqual({
      owner: { tenantId: expect.any(String), userId: expect.any(String), role: "OWNER" },
      member: { tenantId: owner.tenantId, userId: expect.any(String), role: "MEMBER" },
      ownerAgain: owner,
    });
  });

  test("different domains get different tenants", async () => {
    const [hdA, hdB] = [newDomain(), newDomain()];

    const a = await joinTenantByDomain({ email: `x@${hdA}`, name: "X", hd: hdA });
    const b = await joinTenantByDomain({ email: `y@${hdB}`, name: "Y", hd: hdB });

    expect(a.tenantId).not.toBe(b.tenantId);
  });
});
