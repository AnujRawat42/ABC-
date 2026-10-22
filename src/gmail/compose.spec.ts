import { describe, expect, test } from "vitest";
import { buildReplyMime } from "./compose";

const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");
const headersOf = (mime: string) => mime.split("\r\n\r\n")[0]!.split("\r\n");
const bodyOf = (mime: string) =>
  Buffer.from(mime.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString("utf8").replace(/\r\n/g, "\n");

describe("buildReplyMime", () => {
  test("threads the reply and encodes subject and body as UTF-8", () => {
    const mime = decode(
      buildReplyMime({
        from: "outreach@agency.com",
        to: ["owner@alpha.com", "editor@gmail.com"],
        subject: "Link exchange — alpha.com",
        inReplyTo: "<abc@mail.alpha.com>",
        body: "Hi Jane,\n\n$60 works — thanks!",
      }),
    );

    expect({ headers: headersOf(mime), body: bodyOf(mime) }).toEqual({
      headers: [
        "From: outreach@agency.com",
        "To: owner@alpha.com, editor@gmail.com",
        `Subject: =?UTF-8?B?${Buffer.from("Re: Link exchange — alpha.com").toString("base64")}?=`,
        "In-Reply-To: <abc@mail.alpha.com>",
        "References: <abc@mail.alpha.com>",
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
      ],
      body: "Hi Jane,\n\n$60 works — thanks!",
    });
  });

  test("does not double the Re: prefix and omits threading headers when unknown", () => {
    const headers = headersOf(
      decode(buildReplyMime({ from: "a@x.com", to: ["b@y.com"], subject: "RE: hello", inReplyTo: null, body: "ok" })),
    );

    expect(headers.filter((h) => /^(Subject|In-Reply-To|References):/.test(h))).toEqual([
      `Subject: =?UTF-8?B?${Buffer.from("RE: hello").toString("base64")}?=`,
    ]);
  });

  test("header values cannot inject extra headers", () => {
    const headers = headersOf(
      decode(
        buildReplyMime({
          from: "a@x.com",
          to: ["b@y.com\r\nBcc: victim@z.com"],
          subject: "hi",
          inReplyTo: "<id>\r\nBcc: victim@z.com",
          body: "ok",
        }),
      ),
    );

    expect(headers.some((h) => h.startsWith("Bcc:"))).toBe(false);
  });
});
