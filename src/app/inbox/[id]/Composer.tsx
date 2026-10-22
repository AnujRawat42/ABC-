"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Send, WandSparkles } from "lucide-react";
import { Module } from "../../ui";
import { generateDraftAction, sendReplyAction } from "../actions";

// `send` replaces the plain reply, e.g. the chain canvas records an offer when it goes out.
export function Composer({
  threadId,
  initialBody,
  draftCost,
  title = "Reply",
  sendLabel = "Send",
  send: sendWith = (body) => sendReplyAction(threadId, body),
}: {
  threadId: string;
  initialBody: string;
  draftCost: number | null;
  title?: string;
  sendLabel?: string;
  send?: (body: string) => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const [body, setBody] = useState(initialBody);
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const generate = () =>
    startTransition(async () => {
      setError(null);
      const result = await generateDraftAction(threadId, instructions);
      if (result.error) setError(result.error);
      else setBody(result.body ?? "");
    });

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await sendWith(body);
      if (result.error) return setError(result.error);
      setBody("");
      router.refresh();
    });

  return (
    <Module title={title}>
      <div className="toolbar">
        <label className="field" style={{ flex: "1 1 280px" }}>
          <span>Instructions for the draft (optional)</span>
          <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. accept $60, offer two of our SaaS sites" />
        </label>
        <button type="button" onClick={generate} disabled={pending}>
          <WandSparkles aria-hidden /> {pending ? "Working…" : "Generate draft"}
          {draftCost !== null && ` · ${draftCost} credits`}
        </button>
      </div>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} aria-label="Reply text" placeholder="Write the reply, or generate a draft and edit it." />
      <div className="toolbar">
        <span className="muted small grow" style={{ flex: 1 }}>Sends from this thread&apos;s own Gmail inbox, in the same thread.</span>
        <button type="button" className="btn-primary" onClick={send} disabled={pending || !body.trim()}>
          <Send aria-hidden /> {pending ? "Working…" : sendLabel}
        </button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
    </Module>
  );
}
