import { describe, expect, test } from "vitest";
import { mapBacklinkRows, mapInventoryRows, mapPaidRows, normalizeDomain, parseTable } from "./csv";

describe("parseTable", () => {
  test("CSV with quotes, escaped quotes, embedded commas and newlines", () => {
    expect(parseTable('a,b,c\r\n"x, y","say ""hi""","multi\nline"\n\n1,2,3\n')).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "multi\nline"],
      ["1", "2", "3"],
    ]);
  });

  test("tab-separated paste from Google Sheets", () => {
    expect(parseTable("Domain\tDR\nfoo.com\t45")).toEqual([
      ["Domain", "DR"],
      ["foo.com", "45"],
    ]);
  });
});

describe("normalizeDomain", () => {
  test.each([
    ["https://www.Example.com/blog/post?x=1", "example.com"],
    ["sub.example.co.uk", "sub.example.co.uk"],
    ["  EXAMPLE.com.  ", "example.com"],
    ["not a domain", null],
    ["", null],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });
});

describe("mapInventoryRows", () => {
  test("auto-maps header variants and parses numbers and favours", () => {
    const table = [
      ["Website", "Domain Rating", "DA", "Monthly Traffic", "Country", "Niche", "Has Favour", "Favour Count"],
      ["https://www.Alpha.com/", "55", "", "12,400", "US", "SaaS, AI", "yes", "3"],
      ["beta.io", "40", "38", "1.2K", "UK", "Lifestyle", "Y", ""],
      ["gamma.net", "70", "61", "2M", "IN", "News", "no", "5"],
    ];

    expect(mapInventoryRows(table)).toEqual({
      rows: [
        { domain: "alpha.com", dr: 55, da: null, traffic: 12400, region: "US", rawIndustry: "SaaS, AI", favourCount: 3 },
        { domain: "beta.io", dr: 40, da: 38, traffic: 1200, region: "UK", rawIndustry: "Lifestyle", favourCount: 1 },
        { domain: "gamma.net", dr: 70, da: 61, traffic: 2000000, region: "IN", rawIndustry: "News", favourCount: 0 },
      ],
      errors: [],
    });
  });

  test("reports bad rows by spreadsheet line number and keeps the good ones", () => {
    const table = [
      ["domain", "dr", "traffic", "region", "industry"],
      ["ok.com", "30", "100", "US", "Tech"],
      ["nope", "30", "100", "US", "Tech"],
      ["bad-dr.com", "abc", "100", "US", "Tech"],
      ["ok.com", "31", "100", "US", "Tech"],
    ];

    expect(mapInventoryRows(table)).toEqual({
      rows: [{ domain: "ok.com", dr: 30, da: null, traffic: 100, region: "US", rawIndustry: "Tech", favourCount: 0 }],
      errors: [
        { line: 3, message: 'Invalid domain "nope"' },
        { line: 4, message: 'Invalid DR "abc"' },
        { line: 5, message: "Duplicate domain ok.com" },
      ],
    });
  });

  test("missing required columns", () => {
    expect(mapInventoryRows([["domain", "dr"]])).toEqual({
      rows: [],
      errors: [{ line: 1, message: "Missing required columns: traffic, region, industry" }],
    });
  });
});

describe("mapBacklinkRows", () => {
  test("maps the agency backlinks sheet; any status is imported; scheme-less URLs get https://; only unusable rows are rejected, with the reason", () => {
    const table = parseTable(
      [
        "Parterned Domain\tBlog\tAnchored Text\tTarget URL\tStatus",
        "Alpha.com\thttps://www.alpha.com/blog/tools\tbest tools\thttps://client.io/tools\tLive",
        "\thttps://beta.net/post\t\thttps://client.io/\t",
        "gamma.org\thttps://gamma.org/x\tx\thttps://client.io/x\tRemoved",
        "epsilon.com\tepsilon.com/blog/y\ty\tclient.io/y\t",
        "delta.com\tnot a url\tx\thttps://client.io/x\tLive",
        "zeta.com\thttps://zeta.com/z\tz\t\tLive",
      ].join("\n"),
    );
    expect(mapBacklinkRows(table)).toEqual({
      rows: [
        { domain: "alpha.com", liveUrl: "https://www.alpha.com/blog/tools", backlinkUrl: "https://client.io/tools", anchorText: "best tools" },
        { domain: "beta.net", liveUrl: "https://beta.net/post", backlinkUrl: "https://client.io/", anchorText: "" },
        { domain: "gamma.org", liveUrl: "https://gamma.org/x", backlinkUrl: "https://client.io/x", anchorText: "x" },
        { domain: "epsilon.com", liveUrl: "https://epsilon.com/blog/y", backlinkUrl: "https://client.io/y", anchorText: "y" },
      ],
      errors: [
        { line: 6, message: 'Invalid blog URL "not a url" (delta.com)' },
        { line: 7, message: 'Invalid target URL "" (zeta.com)' },
      ],
    });
  });

  test("needs blog and target URL columns", () => {
    expect(mapBacklinkRows([["Domain", "Status"]]).errors).toEqual([{ line: 1, message: "Missing required columns: blog, target" }]);
  });
});

describe("mapPaidRows", () => {
  test("maps domain and fee; $ and commas are fine; bad rows are rejected with the reason", () => {
    const table = parseTable(["Domain,Fee", "Alpha.com,80", "https://www.beta.io/,\"$1,200\"", "gamma.org,", "not a domain,50", "alpha.com,90"].join("\n"));
    expect(mapPaidRows(table)).toEqual({
      rows: [
        { domain: "alpha.com", fee: 80 },
        { domain: "beta.io", fee: 1200 },
      ],
      errors: [
        { line: 4, message: 'Invalid fee "" (gamma.org)' },
        { line: 5, message: 'Invalid domain "not a domain"' },
        { line: 6, message: "Duplicate domain alpha.com" },
      ],
    });
  });

  test("needs domain and fee columns", () => {
    expect(mapPaidRows([["Domain"]]).errors).toEqual([{ line: 1, message: "Missing required columns: fee" }]);
  });
});
