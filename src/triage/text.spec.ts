import { describe, expect, test } from "vitest";
import { brandDomain, domainCandidates, isBounce, mentionedDomains, priceCandidates, stripQuoted, subjectBrand, urlCandidates } from "./text";

describe("stripQuoted", () => {
  test("drops Gmail-style quoted history", () => {
    expect(
      stripQuoted("Sounds good, $60 works.\n\nOn Mon, Jan 5, 2026 at 10:00 AM Ann <ann@x.com> wrote:\n> Can you do $50?\n> thanks"),
    ).toBe("Sounds good, $60 works.");
  });

  test("drops Outlook-style original message and signatures", () => {
    expect(stripQuoted("Live now: https://a.com/post\n-- \nJane Doe\nEditor\n-----Original Message-----\nFrom: x")).toBe(
      "Live now: https://a.com/post",
    );
    expect(stripQuoted("Done.\n\nFrom: Ann <ann@x.com>\nSent: Monday\nSubject: Re: hi")).toBe("Done.");
  });

  test("leaves a plain message alone", () => {
    expect(stripQuoted("  Hi,\nwe accept guest posts.  ")).toBe("Hi,\nwe accept guest posts.");
  });
});

describe("priceCandidates", () => {
  test("finds dollar amounts in common spellings, deduped", () => {
    expect(priceCandidates("Our fee is $75, or USD 1,200 for two. 50 dollars for an insert; $75 again. 2 links")).toEqual([
      "$75",
      "$1200",
      "$50",
    ]);
  });
});

describe("urlCandidates", () => {
  test("finds URLs, trims trailing punctuation, dedupes", () => {
    expect(urlCandidates("Live here: https://blog.site.com/post-1. Also (http://x.io/a?b=1), https://blog.site.com/post-1")).toEqual([
      "https://blog.site.com/post-1",
      "http://x.io/a?b=1",
    ]);
  });
});

describe("domainCandidates", () => {
  test("sender domains first, then linked hosts; skips free mail, our own domains and repeats", () => {
    expect(
      domainCandidates(
        [
          { fromEmail: "editor@Alpha.com", text: "See https://www.alpha.com/rates and https://beta.io/post." },
          { fromEmail: "jane@gmail.com", text: "My site: http://gamma.net, ours: https://agency.test/x" },
        ],
        ["agency.test"],
      ),
    ).toEqual(["alpha.com", "beta.io", "gamma.net"]);
  });

  test("hosts we offered in our own messages are not the partner's, unless they write from them", () => {
    expect(
      domainCandidates(
        [{ fromEmail: "ed@meetedgar.com", text: "I like https://meetedgar.com/blog and https://mailercloud.com, my site https://alpha.com" }],
        [],
        ["meetedgar.com", "mailercloud.com"],
      ),
    ).toEqual(["meetedgar.com", "alpha.com"]);
  });
});

describe("mentionedDomains", () => {
  test("bare domains and link hosts in a message, lower-cased, no www", () => {
    expect(mentionedDomains("Our sites: MeetEdgar.com, https://www.mailercloud.com/blog and powerdmarc.com. Mail shubham@scalelinks.com")).toEqual([
      "meetedgar.com",
      "mailercloud.com",
      "powerdmarc.com",
      "scalelinks.com",
    ]);
  });
});

describe("subjectBrand", () => {
  test.each([
    ["Potential Collaboration Request for ProProfs!", "ProProfs"],
    ["Re: Potential Collaboration Request for Octal IT Solution (CMMI Level 3)", "Octal IT Solution"],
    ["Subject: Potential Collaboration Request for Whydonate: Crowdfunding", "Whydonate"],
    ["Potential Collaboration with GEP", "GEP"],
    ["Backlink Opportunity on ays-pro.com", "ays-pro.com"],
    ["GrowthScribe X  Scalelinks  - Web3 Link Collaboration", "GrowthScribe"],
    [" Boost Digitalsamba\u2019s Authority via Niche Backlinks", "Digitalsamba"],
    ["Not Your Usual Guest Post Pitch Promise - Priyanka", undefined],
    ["Backlinks", undefined],
  ])("%s", (subject, brand) => {
    expect(subjectBrand(subject)).toBe(brand);
  });
});

describe("brandDomain", () => {
  test.each([
    ["ProProfs", ["x.io", "proprofs.com"], "proprofs.com"],
    ["Guides for Brides", ["guidesforbrides.co.uk"], "guidesforbrides.co.uk"],
    ["ays-pro.com", ["ays-pro.com"], "ays-pro.com"],
    ["Kapture", ["kapturecx.com"], "kapturecx.com"],
    ["Octal IT Solution", ["octalsoftware.com"], undefined],
    ["Bit", ["bitly.com", "bit.ai"], "bit.ai"],
    ["Sales", ["salesflare.com", "salesforce.com"], undefined],
  ])("%s in %j", (brand, domains, domain) => {
    expect(brandDomain(brand, domains)).toBe(domain);
  });
});

describe("isBounce", () => {
  test("delivery failures from the mail system, not people", () => {
    expect(
      [
        { fromEmail: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)" },
        { fromEmail: "postmaster@outlook.com", subject: "Potential Collaboration Request for X!" },
        { fromEmail: "notification@system.greenradar.com", subject: "Undeliverable: Potential Collaboration Request" },
        { fromEmail: "x@y.com", subject: "Mail delivery failed: returning message to sender" },
        { fromEmail: "ed@partner.com", subject: "Re: Potential Collaboration Request for X!" },
        { fromEmail: "ed@partner.com", subject: "Re: delivery of the guest post" },
      ].map(isBounce),
    ).toEqual([true, true, true, true, false, false]);
  });
});
