"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

// One row per B domain the client picked.
export function PartnerRows({ initial = 3, domains }: { initial?: number; domains: string[] }) {
  const [rows, setRows] = useState(() => Array.from({ length: initial }, (_, i) => i));
  const [next, setNext] = useState(initial);

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <datalist id="inventory-domains">
        {domains.map((d) => <option key={d} value={d} />)}
      </datalist>
      {rows.map((key, i) => (
        <div key={key} className="partner-row">
          <input name="domain" list="inventory-domains" autoComplete="off" placeholder="Pick from inventory or type" aria-label={`Domain ${i + 1}`} />
          <button type="button" className="btn-quiet" aria-label={`Remove row ${i + 1}`} onClick={() => setRows(rows.filter((k) => k !== key))} disabled={rows.length === 1}>
            <X aria-hidden />
          </button>
        </div>
      ))}
      <div>
        <button type="button" onClick={() => (setRows([...rows, next]), setNext(next + 1))}>
          <Plus aria-hidden /> Add domain
        </button>
      </div>
    </div>
  );
}
