"use client";

import { useActionState, useState } from "react";
import { Module } from "../../ui";
import { createSingleAbcAction } from "../actions";

type ClientOption = { id: string; name: string; website: string };

export function SingleAbcForm({ clients, domains }: { clients: ClientOption[]; domains: string[] }) {
  const [error, action, pending] = useActionState<string | null, FormData>(createSingleAbcAction, null);
  const [client, setClient] = useState({ name: "", website: "" });

  return (
    <form action={action} className="mosaic">
      <Module title="Client" span={5}>
        <div style={{ display: "grid", gap: 12 }}>
          <label className="field">
            <span>Existing client</span>
            <select defaultValue="" onChange={(e) => setClient(clients.find((c) => c.id === e.target.value) ?? { name: "", website: "" })}>
              <option value="">New client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Name</span>
            <input name="clientName" required value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Website</span>
            <input name="clientWebsite" inputMode="url" required placeholder="client.com" value={client.website} onChange={(e) => setClient({ ...client, website: e.target.value })} />
          </label>
        </div>
      </Module>
      <Module title="Domain the client picked" span={7}>
        <p className="muted small" style={{ marginBottom: 10 }}>New domains are added to Inventory. Price, anchor and client URL are set on its canvas.</p>
        <datalist id="inventory-domains">
          {domains.map((d) => <option key={d} value={d} />)}
        </datalist>
        <input name="domain" required list="inventory-domains" autoComplete="off" placeholder="Pick from inventory or type" aria-label="Domain" />
      </Module>
      <div className="span-12 toolbar">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Creating…" : "Create Single ABC"}</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div>
    </form>
  );
}
