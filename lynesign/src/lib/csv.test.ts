import { describe, expect, it } from "vitest";

import { csvResponse, toCsv } from "@/lib/csv";

const BOM = "\uFEFF";

describe("toCsv", () => {
  it("writes a header and rows as Excel reads them", () => {
    expect(toCsv(["Name", "Plays"], [["Front", 3], ["Back", null]])).toBe(
      `${BOM}Name,Plays\r\nFront,3\r\nBack,\r\n`,
    );
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(toCsv(["A"], [['He said "hi", twice'], ["two\nlines"]])).toBe(
      `${BOM}A\r\n"He said ""hi"", twice"\r\n"two\nlines"\r\n`,
    );
  });

  // A name is typed by whoever made it, and opened by whoever downloads the file.
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])("never lets %j run as a formula", (text) => {
    const [, cell] = toCsv(["A"], [[text]]).split("\r\n", 2);
    expect(cell.replace(/^"/, "").startsWith("'")).toBe(true);
  });

  it("leaves numbers as numbers", () => {
    expect(toCsv(["A"], [[-5]])).toBe(`${BOM}A\r\n-5\r\n`);
  });
});

describe("csvResponse", () => {
  it("downloads under the name given", async () => {
    const response = csvResponse("report.csv", ["A"], [["x"]]);

    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="report.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("A\r\nx\r\n");
  });
});
