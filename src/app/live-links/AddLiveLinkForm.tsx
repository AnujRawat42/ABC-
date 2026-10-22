"use client";

import { useActionState } from "react";
import { addLiveLinkAction, type ImportState } from "../inventory/actions";

export function AddLiveLinkForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(addLiveLinkAction, null);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <form action={action} style={{ display: "grid", gap: 12 }}>
      <div className="field-grid">
        <label className="field">
          <span>Partner domain</span>
          <input name="domain" placeholder="partner.com (blank = from live URL)" />
        </label>
        <label className="field">
          <span>Live URL (page with the link)</span>
          <input name="blog" required placeholder="https://partner.com/blog/post" />
        </label>
        <label className="field">
          <span>Anchor</span>
          <input name="anchor" placeholder="anchor text" />
        </label>
        <label className="field">
          <span>Backlink (target URL)</span>
          <input name="target" required placeholder="https://client.com/page" />
        </label>
        <label className="field">
          <span>Live since</span>
          <input type="date" name="liveAt" defaultValue={today} />
        </label>
      </div>
      <span className="inline">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Adding…" : "Add link"}</button>
        <a className="btn btn-quiet" href="/live-links">Close</a>
      </span>
      {state && (
        <div role="status" className={state.errors.length ? "notice" : "notice ok"} style={{ display: "block" }}>
          <p><strong>{state.message}</strong></p>
          {state.errors.length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {state.errors.map((e) => <li key={e.message}>{e.message}</li>)}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
