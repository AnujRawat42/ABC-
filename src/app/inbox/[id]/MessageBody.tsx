"use client";

import { useRef, useState } from "react";
import { stripQuoted } from "@/triage/text";

// ponytail: Gmail/Yahoo/plain-blockquote quoting only; add Outlook's #divRplyFwdMsg when it shows up.
const QUOTED = ".gmail_quote, .yahoo_quoted, blockquote";

// Partner HTML is untrusted: no scripts (sandbox has no allow-scripts, CSP blocks them too), links open in a new tab.
// allow-same-origin only lets us measure the height and toggle quoted text from here.
const frame = (html: string) => `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data: cid:; style-src 'unsafe-inline'; font-src https: data:">
<base target="_blank">
<style>
  body { margin: 12px; font: 13px/1.6 ui-sans-serif, system-ui, sans-serif; color: #111; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  body:not(.quoted) :is(${QUOTED}) { display: none; }
</style>
${html}`;

export function MessageBody({ html, text }: { html: string | null; text: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [hasQuoted, setHasQuoted] = useState(false);
  const [showQuoted, setShowQuoted] = useState(false);

  const fit = () => {
    const doc = ref.current?.contentDocument;
    if (doc) ref.current!.style.height = `${doc.documentElement.scrollHeight}px`;
  };
  const toggle = () => {
    ref.current?.contentDocument?.body.classList.toggle("quoted", !showQuoted);
    setShowQuoted(!showQuoted);
    requestAnimationFrame(fit);
  };

  if (!html) {
    const fresh = stripQuoted(text);
    const quoted = text.slice(fresh.length).trim();
    return (
      <div className="message-body">
        <pre>{fresh || text}</pre>
        {fresh && quoted && (
          <details>
            <summary>Show quoted text</summary>
            <pre className="muted">{quoted}</pre>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="message-body">
      <iframe
        ref={ref}
        title="Message"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={frame(html)}
        onLoad={() => {
          setHasQuoted(!!ref.current?.contentDocument?.querySelector(QUOTED));
          fit();
        }}
      />
      {hasQuoted && (
        <button type="button" className="btn-quiet" onClick={toggle}>
          {showQuoted ? "Hide quoted text" : "Show quoted text"}
        </button>
      )}
    </div>
  );
}
