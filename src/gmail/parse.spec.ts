import { describe, expect, test } from "vitest";
import { parseGmailMessage } from "./parse";

const b64 = (s: string) => Buffer.from(s).toString("base64url");

describe("parseGmailMessage", () => {
  test("multipart inbound message", () => {
    const parsed = parseGmailMessage({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX", "UNREAD"],
      internalDate: "1767225600000",
      payload: {
        mimeType: "multipart/mixed",
        headers: [
          { name: "From", value: '"Doe, Jane" <Jane@Partner.com>' },
          { name: "To", value: "outreach@agency.com, \"Ops, Team\" <ops@agency.com>" },
          { name: "Cc", value: "boss@agency.com" },
          { name: "Subject", value: "Re: link swap" },
          { name: "Message-ID", value: "<abc@mail.partner.com>" },
        ],
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: b64("Sure, $50 works.") } },
              { mimeType: "text/html", body: { data: b64("<p>Sure, $50 works.</p>") } },
            ],
          },
          { mimeType: "application/pdf", filename: "rates.pdf", body: { attachmentId: "a1" } },
        ],
      },
    });

    expect(parsed).toEqual({
      gmailMessageId: "m1",
      gmailThreadId: "t1",
      direction: "INBOUND",
      fromEmail: "jane@partner.com",
      toEmails: ["outreach@agency.com", "ops@agency.com", "boss@agency.com"],
      subject: "Re: link swap",
      sentAt: new Date(1767225600000),
      bodyText: "Sure, $50 works.",
      bodyHtml: "<p>Sure, $50 works.</p>",
      rfcMessageId: "<abc@mail.partner.com>",
    });
  });

  test("sent html-only message falls back to stripped html for text", () => {
    const parsed = parseGmailMessage({
      id: "m2",
      threadId: "t1",
      labelIds: ["SENT"],
      internalDate: "1767225600000",
      payload: {
        mimeType: "text/html",
        headers: [{ name: "From", value: "outreach@agency.com" }, { name: "To", value: "jane@partner.com" }],
        body: { data: b64("<div>Hi&nbsp;Jane,<br>here are our sites</div>") },
      },
    });

    expect(parsed).toMatchObject({ direction: "OUTBOUND", subject: "", bodyText: "Hi Jane,\nhere are our sites" });
  });

  test("HTML-only message: text drops head, style and script blocks and decodes numeric entities", () => {
    const html =
      "<html><head><title>T</title><style>.x{color:red}</style></head><body><script>alert(1)</script><div>Hi&#8217;s there</div><p>Price: $50</p></body></html>";
    const parsed = parseGmailMessage({
      id: "m2",
      threadId: "t2",
      internalDate: "0",
      payload: { mimeType: "text/html", headers: [], body: { data: b64(html) } },
    });
    expect(parsed.bodyText).toBe("Hi\u2019s there\nPrice: $50");
  });
});

