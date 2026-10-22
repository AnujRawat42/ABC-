"use client";

import { useActionState, type ReactNode } from "react";
import type { ImportState } from "./actions";

export function ImportForm({
  action: importAction,
  help,
  placeholder,
}: {
  action: (state: ImportState, form: FormData) => Promise<ImportState>;
  help: ReactNode;
  placeholder: string;
}) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importAction, null);

  return (
    <form action={action} style={{ display: "grid", gap: 10 }}>
      <p className="muted small">{help}</p>
      <label className="field">
        <span>CSV file</span>
        <input type="file" name="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" />
      </label>
      <label className="field">
        <span>Or paste rows</span>
        <textarea name="text" rows={6} placeholder={placeholder} />
      </label>
      <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Importing…" : "Import"}</button>
      {state && (
        <div role="status" className={state.errors.length ? "notice" : "notice ok"} style={{ display: "block" }}>
          <p>
            <strong>{state.message}</strong>
          </p>
          {state.errors.length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {state.errors.map((e) => (
                <li key={e.line}>Line {e.line}: {e.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
