import type { gmail_v1 } from "@googleapis/gmail";

export type ParsedMessage = {
  gmailMessageId: string;
  gmailThreadId: string;
  direction: "INBOUND" | "OUTBOUND";
  fromEmail: string;
  toEmails: string[];
  subject: string;
  sentAt: Date;
  bodyText: string;
  bodyHtml: string | null;
  rfcMessageId: string | null;
};

const EMAIL = /[^\s<>,"]+@[^\s<>,"]+/g;

const emailsIn = (header: string) => (header.match(EMAIL) ?? []).map((e) => e.toLowerCase());

function findBody(part: gmail_v1.Schema$MessagePart | undefined, mimeType: string): string | null {
  if (!part) return null;
  if (part.mimeType === mimeType && !part.filename && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const found = findBody(child, mimeType);
    if (found !== null) return found;
  }
  return null;
}

const htmlToText = (html: string) =>
  html
    .replace(/<(head|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();

export function parseGmailMessage(message: gmail_v1.Schema$Message): ParsedMessage {
  const header = (name: string) =>
    message.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
  const bodyHtml = findBody(message.payload, "text/html");

  return {
    gmailMessageId: message.id!,
    gmailThreadId: message.threadId!,
    direction: message.labelIds?.includes("SENT") ? "OUTBOUND" : "INBOUND",
    fromEmail: emailsIn(header("From"))[0] ?? "",
    toEmails: [...emailsIn(header("To")), ...emailsIn(header("Cc"))],
    subject: header("Subject"),
    sentAt: new Date(Number(message.internalDate)),
    bodyText: findBody(message.payload, "text/plain") ?? (bodyHtml ? htmlToText(bodyHtml) : ""),
    bodyHtml,
    rfcMessageId: header("Message-ID") || null,
  };
}
