import { choice, noul } from "@typesafe-ai/sdk";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { withTenant, type TenantId } from "@/db";
import { emailMessages, emailThreads, inboxes, inventorySites, partnerRequests, siteContacts, siteThreads } from "@/db/schema";
import { askJev, forEachConcurrently, JEV_AUTO, JEV_CONCURRENCY, JEV_MODEL, JEV_REVIEW, type AskJev } from "@/jev";
import { raiseTask } from "@/tasks/tasks";
import { brandDomain, domainCandidates, isBounce, mentionedDomains, priceCandidates, stripQuoted, subjectBrand, urlCandidates } from "./text";

export const INTENTS = {
  confirmed_partner: "Agrees to work with us, confirms a link exchange partnership, or shares their guidelines, conditions or sites for the exchange",
  price_negotiation: "Discusses, asks for, or counters a price or fee",
  asks_what_we_offer: "Asks which sites or placements we can offer in return, or is waiting on us or chasing us for our sites, request or update",
  chose_domain: "Picks one of the domains we offered",
  link_live: "Says our link is published or shares the live URL",
  their_link_request: "Asks us to place their link on one of our sites",
  declined_request: "Turns down this particular request, domain or price, but does not refuse link exchanges in general",
  declined: "Refuses link exchanges and link insertions altogether: they don't do them, aren't interested, or stop working with us",
  out_of_office: "Automatic out-of-office or vacation reply",
  not_link_related: "Newsletter, notification, Slack or community digest, report, job application, automatic ticket or acknowledgement, or anything unrelated to link building",
  other: "Anything else about our link building work",
} as const;

const NOT_ACTIONABLE = new Set(["out_of_office", "not_link_related"]);
// A reply showing interest in working with us; a decline never makes a domain a partner.
// A favour Jev reads in the conversation becomes a suggestion; a human confirms it into the ledger.
const FAVOUR_EVENTS = {
  they_owe_us: "We placed the partner's link for free, so they now owe us a favour",
  we_owe_them: "The partner placed our link for free, as a favour to us",
  none: "No free placement done as a favour: a paid deal, a swap, or nothing placed yet",
};
const FAVOUR_DELTA: Record<string, 1 | -1> = { they_owe_us: 1, we_owe_them: -1 };
const INTEREST_INTENTS = new Set(["price_negotiation", "asks_what_we_offer"]);
const PARTNER_INTENTS = new Set(["confirmed_partner", "price_negotiation", "asks_what_we_offer", "chose_domain", "link_live", "their_link_request", "declined_request"]);
const CONVERSATION_MESSAGES = 12;
const MESSAGE_CHARS = 1500;

export async function triagePendingThreads(tenantId: TenantId, ask: AskJev = askJev, limit = 50): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const pending = await tx
      .select({ id: emailThreads.id, subject: emailThreads.subject })
      .from(emailThreads)
      .where(and(eq(emailThreads.triagePending, true), eq(emailThreads.tracked, true)))
      .limit(limit);

    const ownDomains = (await tx.select({ email: inboxes.emailAddress }).from(inboxes)).map((i) => i.email.split("@")[1]!);

    // ponytail: threads share one transaction, so their queries queue on one connection; only the Jev calls overlap.
    await forEachConcurrently(pending, JEV_CONCURRENCY, async (thread) => {
      const messages = await tx
        .select({ id: emailMessages.id, direction: emailMessages.direction, fromEmail: emailMessages.fromEmail, subject: emailMessages.subject, bodyText: emailMessages.bodyText })
        .from(emailMessages)
        .where(eq(emailMessages.threadId, thread.id))
        .orderBy(asc(emailMessages.sentAt));
      const bounce = (m: (typeof messages)[number]) => m.direction === "INBOUND" && isBounce(m);
      // Only bounces ever came back: nobody read our mail. A person who replied before a later bounce is a conversation.
      if (messages.some(bounce) && messages.every((m) => m.direction === "OUTBOUND" || bounce(m))) {
        await tx
          .update(emailThreads)
          .set({ triagePending: false, needsReply: false, jevIntent: "bounced", jevConfidence: 1, jevAnswers: null, jevModel: "rule", jevEvaluatedAt: new Date() })
          .where(eq(emailThreads.id, thread.id));
        return;
      }
      const recent = messages.filter((m) => !bounce(m)).slice(-CONVERSATION_MESSAGES);
      const conversation = recent.map((m) => ({
        from: m.direction === "INBOUND" ? "partner" : "us",
        text: stripQuoted(m.bodyText).slice(0, MESSAGE_CHARS),
      }));
      const latest = conversation.findLast((m) => m.from === "partner")?.text ?? "";
      const prices = priceCandidates(latest);
      const urls = urlCandidates(latest);
      const [linked] = await tx
        .select({ siteId: siteThreads.siteId, isPrimary: siteThreads.isPrimary })
        .from(siteThreads)
        .where(eq(siteThreads.threadId, thread.id))
        .orderBy(desc(siteThreads.isPrimary))
        .limit(1);
      // Domains in our own mail are the sites we offered, never the partner's.
      const offered = messages.filter((m) => m.direction === "OUTBOUND").flatMap((m) => mentionedDomains(m.bodyText));
      const domains = linked?.isPrimary
        ? []
        : domainCandidates(
            recent.filter((m) => m.direction === "INBOUND").map((m) => ({ fromEmail: m.fromEmail, text: stripQuoted(m.bodyText) })),
            ownDomains,
            offered,
          );
      // Our outreach subject names the partner ("… Request for ProProfs!"); a partner's own subject may name anyone.
      const brand = messages[0]?.direction === "OUTBOUND" ? subjectBrand(thread.subject) : undefined;
      const named = brand ? brandDomain(brand, domains) : undefined;

      const answers = await ask(
        { conversation, latest_partner_message: latest, price_options: prices, url_options: urls, domain_options: domains },
        {
          needs_reply: noul("Does `latest_partner_message` ask us something or expect a response from us?"),
          intent: choice("What is `latest_partner_message` mainly about?", INTENTS),
          ever_agreed: noul(
            "In `conversation`, has the partner at any point shown they are open to working with us on links: said yes, said they are interested, asked which sites we have, shared their sites or price, or asked us to send our request? Answer no if they only refused, or if every reply was automatic (out of office, bounce, support ticket).",
          ),
          wants_cash: noul("In `latest_partner_message`, does the partner ask to be paid money?"),
          wants_swap: noul("In `latest_partner_message`, does the partner ask for a link on one of our sites in return?"),
          favour_event: choice("In the newest messages of `conversation`, did one side just place the other's link for free, as a favour?", FAVOUR_EVENTS),
          ...(prices.length && {
            price_ask: choice("Which amount in `price_options` is the price the partner asks us to pay?", {
              ...Object.fromEntries(prices.map((p) => [p, null])),
              none: "No price is asked in `latest_partner_message`",
            }),
          }),
          ...(urls.length && {
            live_url: choice("Which URL in `url_options` is the live page where our link was published?", {
              ...Object.fromEntries(urls.map((u) => [u, null])),
              none: "None of these is a page with our published link",
            }),
          }),
          ...(domains.length && !named && {
            partner_domain: choice("Which domain in `domain_options` is the website the partner owns or offers for links?", {
              ...Object.fromEntries(domains.map((d) => [d, null])),
              none: "None of these is the partner's website",
            }),
          }),
        },
      );

      let siteId = linked?.siteId;
      const pick: { choice: string; confidence: number } | undefined = named ? { choice: named, confidence: 1 } : answers.partner_domain;
      const partner =
        answers.intent.choice !== "declined" &&
        ((PARTNER_INTENTS.has(answers.intent.choice) && answers.intent.confidence >= JEV_REVIEW) || answers.ever_agreed.noul >= JEV_REVIEW);
      if (pick && pick.choice !== "none" && partner && pick.confidence >= JEV_REVIEW) {
        // Metrics stay empty until the inventory sheet is uploaded. A domain new to inventory needs no Gmail
        // discovery: this thread becomes primary and its senders become the contacts.
        const sure = Math.min(answers.intent.confidence, pick.confidence) >= JEV_AUTO;
        const [created] = await tx
          .insert(inventorySites)
          .values({ tenantId, domain: pick.choice, threadNeedsReview: !sure, discoveryState: "DONE" })
          .onConflictDoNothing()
          .returning({ id: inventorySites.id });
        const [site] = await tx.select({ id: inventorySites.id }).from(inventorySites).where(eq(inventorySites.domain, pick.choice));
        siteId = site!.id;
        await tx.insert(siteThreads).values({ tenantId, siteId: site!.id, threadId: thread.id, isPrimary: !!created }).onConflictDoNothing();
        const senders = [...new Set(recent.filter((m) => m.direction === "INBOUND").map((m) => m.fromEmail.toLowerCase()))];
        if (created && senders.length) {
          await tx
            .insert(siteContacts)
            .values(senders.map((email) => ({ tenantId, siteId: site!.id, email, source: "THREAD" as const })))
            .onConflictDoNothing();
        }
      }

      if (siteId && answers.intent.choice === "their_link_request" && answers.intent.confidence >= JEV_REVIEW) {
        await tx.insert(partnerRequests).values({ tenantId, siteId, threadId: thread.id }).onConflictDoNothing();
      }
      const favour = FAVOUR_DELTA[answers.favour_event.choice];
      if (siteId && favour && answers.favour_event.confidence >= JEV_REVIEW) {
        // ponytail: one suggestion per thread per direction ever; a second favour in the same thread needs a manual entry.
        await raiseTask(tx, tenantId, {
          type: "FAVOR_SUGGESTED",
          dedupeKey: `FAVOR_SUGGESTED:${thread.id}:${favour}`,
          threadId: thread.id,
          siteId,
          payload: { delta: favour, confidence: answers.favour_event.confidence },
        });
      }

      await tx
        .update(emailThreads)
        .set({
          triagePending: false,
          needsReply:
            recent.at(-1)?.direction === "INBOUND" && answers.needs_reply.noul >= JEV_REVIEW && !NOT_ACTIONABLE.has(answers.intent.choice),
          jevIntent: answers.intent.choice,
          jevConfidence: answers.intent.confidence,
          jevAnswers: answers,
          jevModel: JEV_MODEL,
          jevEvaluatedAt: new Date(),
          ...((answers.ever_agreed.noul >= JEV_REVIEW || (INTEREST_INTENTS.has(answers.intent.choice) && answers.intent.confidence >= JEV_REVIEW)) && { partnerConfirmedAt: sql`coalesce(${emailThreads.partnerConfirmedAt}, now())` }),
        })
        .where(eq(emailThreads.id, thread.id));
    });
    return pending.length;
  });
}
