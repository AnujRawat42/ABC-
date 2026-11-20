import type { gmail_v1 } from "@googleapis/gmail";

type Msg = gmail_v1.Schema$Message;

export const msg = (
  id: string,
  threadId: string,
  at: number,
  {
    from = "partner@site.test",
    to = "outreach@agency.test",
    subject = `subject ${threadId}`,
    body = id,
    labels = ["INBOX"],
  }: { from?: string; to?: string; subject?: string; body?: string; labels?: string[] } = {},
): Msg => ({
  id,
  threadId,
  labelIds: labels,
  internalDate: String(at),
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "From", value: from },
      { name: "To", value: to },
      { name: "Subject", value: subject },
      { name: "Message-ID", value: `<${id}@mail.test>` },
    ],
    body: { data: Buffer.from(body).toString("base64url") },
  },
});

const textOf = (m: Msg) =>
  [...(m.payload?.headers ?? []).map((h) => h.value), Buffer.from(m.payload?.body?.data ?? "", "base64url").toString()].join(" ");

// Minimal in-memory Gmail: only the calls Tren makes.
export function fakeGmail() {
  const mailbox = {
    historyId: "100",
    historyExpired: false,
    revoked: false,
    // Thread and message calls Gmail will still answer before returning its per-minute quota error.
    quotaLeft: Infinity,
    threadCalls: 0,
    messages: [] as Msg[],
    sent: [] as string[],
    history: [] as { id: string; message: Msg }[],
    labels: [] as { id: string; name: string }[],
    threadLabels: new Map<string, Set<string>>(),
    deliver(message: Msg) {
      this.historyId = String(Number(this.historyId) + 1);
      this.messages.push(message);
      this.history.push({ id: this.historyId, message });
    },
  };
  const guard = () => {
    if (mailbox.revoked) throw Object.assign(new Error("invalid_grant"), { response: { data: { error: "invalid_grant" } } });
  };
  const quota = () => {
    guard();
    mailbox.threadCalls++;
    if (mailbox.quotaLeft-- <= 0) {
      throw Object.assign(new Error("Quota exceeded for quota metric 'Queries' and limit 'Queries per minute per user'"), { status: 429 });
    }
  };
  const gmail = {
    users: {
      getProfile: async () => (guard(), { data: { historyId: mailbox.historyId } }),
      history: {
        list: async ({ startHistoryId }: { startHistoryId: string }) => {
          guard();
          if (mailbox.historyExpired) throw Object.assign(new Error("Not Found"), { status: 404 });
          const history = mailbox.history
            .filter((h) => Number(h.id) > Number(startHistoryId))
            .map((h) => ({ id: h.id, messagesAdded: [{ message: { id: h.message.id, threadId: h.message.threadId } }] }));
          return { data: { history, historyId: mailbox.historyId } };
        },
      },
      labels: {
        list: async () => (guard(), { data: { labels: mailbox.labels } }),
        create: async ({ requestBody }: { requestBody: { name: string } }) => {
          guard();
          const label = { id: `Label_${mailbox.labels.length + 1}`, name: requestBody.name };
          mailbox.labels.push(label);
          return { data: label };
        },
      },
      threads: {
        modify: async ({ id, requestBody }: { id: string; requestBody: { addLabelIds?: string[]; removeLabelIds?: string[] } }) => {
          guard();
          const set = mailbox.threadLabels.get(id) ?? new Set<string>();
          for (const l of requestBody.removeLabelIds ?? []) set.delete(l);
          for (const l of requestBody.addLabelIds ?? []) set.add(l);
          mailbox.threadLabels.set(id, set);
          return { data: { id } };
        },
        get: async ({ id }: { id: string }) => (quota(), { data: { id, messages: mailbox.messages.filter((m) => m.threadId === id) } }),
        // `subject:(a OR "b c")` matches any term in the Subject header; anything else is a plain text search.
        // A trailing `-subject:x` drops threads whose subject has x. pageToken is an offset into the result list.
        list: async ({ q: query, maxResults = 100, pageToken }: { q: string; maxResults?: number; pageToken?: string }) => {
          quota();
          const excluded = [...query.matchAll(/ -subject:(\S+)/g)].map((m) => m[1]!.toLowerCase());
          const q = query.replace(/ -subject:\S+/g, "");
          const subjectTerms = q.match(/^subject:\((.*)\)$/)?.[1]!.split(" OR ").map((t) => t.replace(/"/g, "").toLowerCase());
          const subjectOf = (m: Msg) => m.payload?.headers?.find((h) => h.name === "Subject")?.value?.toLowerCase() ?? "";
          const matches = (m: Msg) =>
            !excluded.some((x) => subjectOf(m).includes(x)) &&
            (subjectTerms ? subjectTerms.some((t) => subjectOf(m).includes(t)) : textOf(m).includes(q.replace(/"/g, "")));
          const ids = [...new Set(mailbox.messages.filter(matches).map((m) => m.threadId!))];
          const start = Number(pageToken ?? 0);
          const next = start + maxResults < ids.length ? String(start + maxResults) : undefined;
          return { data: { threads: ids.slice(start, start + maxResults).map((id) => ({ id })), nextPageToken: next } };
        },
      },
      messages: {
        get: async ({ id }: { id: string }) => (quota(), { data: mailbox.messages.find((m) => m.id === id)! }),
        // Records the raw MIME so tests can inspect exactly what was sent.
        send: async ({ requestBody }: { requestBody: { raw: string; threadId: string } }) => {
          guard();
          const mime = Buffer.from(requestBody.raw, "base64url").toString("utf8");
          const [head, encodedBody = ""] = mime.split("\r\n\r\n");
          const headers = head!.split("\r\n").map((line) => {
            const [name, ...rest] = line.split(": ");
            return { name, value: rest.join(": ") };
          });
          const id = `sent-${mailbox.messages.length + 1}`;
          mailbox.sent.push(mime);
          mailbox.deliver({
            id,
            threadId: requestBody.threadId,
            labelIds: ["SENT"],
            internalDate: String(Date.now()),
            payload: {
              mimeType: "text/plain",
              headers,
              body: { data: Buffer.from(encodedBody.replace(/\r\n/g, ""), "base64").toString("base64url") },
            },
          });
          return { data: { id, threadId: requestBody.threadId } };
        },
      },
    },
  } as unknown as gmail_v1.Gmail;
  return { mailbox, factory: () => gmail, gmail };
}
