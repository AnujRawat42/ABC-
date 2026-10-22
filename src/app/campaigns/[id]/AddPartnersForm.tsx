"use client";

import { useActionState } from "react";
import { addPartnersAction } from "../actions";
import { PartnerRows } from "../PartnerRows";

export function AddPartnersForm({ campaignId, domains }: { campaignId: string; domains: string[] }) {
  const [error, action, pending] = useActionState<string | null, FormData>(addPartnersAction.bind(null, campaignId), null);
  return (
    <form action={action} style={{ display: "grid", gap: 10 }}>
      <PartnerRows initial={1} domains={domains} />
      <div className="toolbar">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Adding…" : "Add to campaign"}</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div>
    </form>
  );
}
