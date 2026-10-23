"use client";

import { Trash2 } from "lucide-react";
import { useTransition } from "react";
import { deleteCampaignAction } from "./actions";

export function DeleteCampaignButton({ id, name, domains, label }: { id: string; name: string; domains: number; label?: string }) {
  const [pending, start] = useTransition();
  const remove = () => {
    if (!confirm(`Delete "${name}" and its ${domains} domain${domains === 1 ? "" : "s"}, with their chains, tasks and link checks? This can't be undone.`)) return;
    start(async () => {
      const error = await deleteCampaignAction(id);
      if (error) alert(error);
    });
  };
  return (
    <button type="button" className="btn-quiet" onClick={remove} disabled={pending} aria-label={`Delete ${name}`}>
      <Trash2 aria-hidden /> {label}
    </button>
  );
}
