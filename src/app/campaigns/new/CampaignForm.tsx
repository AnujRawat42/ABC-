"use client";

import { useActionState, type InputHTMLAttributes } from "react";
import { Module } from "../../ui";
import { createCampaignAction } from "../actions";
import { PartnerRows } from "../PartnerRows";

export function CampaignForm({ domains }: { domains: string[] }) {
  const [error, action, pending] = useActionState<string | null, FormData>(createCampaignAction, null);
  const field = (name: string, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input name={name} required {...props} />
    </label>
  );

  return (
    <form action={action} className="mosaic">
      <Module title="Client" span={5}>
        <div style={{ display: "grid", gap: 12 }}>
          {field("clientName", "Name")}
          {field("clientWebsite", "Website", { type: "url", placeholder: "https://client.com" })}
          {field("name", "Campaign name", { placeholder: "e.g. Pollo AI — October" })}
        </div>
      </Module>
      <Module title="Domains the client picked" span={7}>
        <p className="muted small" style={{ marginBottom: 10 }}>Each domain gets its own chain. New domains are added to Inventory. Price, anchor and client URL are set per domain on its canvas.</p>
        <PartnerRows domains={domains} />
      </Module>
      <div className="span-12 toolbar">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Creating…" : "Create campaign"}</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div>
    </form>
  );
}
