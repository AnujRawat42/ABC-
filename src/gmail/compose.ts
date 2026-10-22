export type Reply = {
  from: string;
  to: string[];
  subject: string;
  inReplyTo: string | null;
  body: string;
};

// Values come from partner emails: never let them break out of their header line.
const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
const encodeWord = (value: string) => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;

// Base64url RFC 822 message for gmail.users.messages.send.
export function buildReplyMime({ from, to, subject, inReplyTo, body }: Reply): string {
  const replySubject = /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`;
  const threading = inReplyTo ? [`In-Reply-To: ${oneLine(inReplyTo)}`, `References: ${oneLine(inReplyTo)}`] : [];
  const headers = [
    `From: ${oneLine(from)}`,
    `To: ${to.map(oneLine).join(", ")}`,
    `Subject: ${encodeWord(oneLine(replySubject))}`,
    ...threading,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const encodedBody = Buffer.from(body.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${encodedBody}`).toString("base64url");
}
