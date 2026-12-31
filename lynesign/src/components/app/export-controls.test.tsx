import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { ExportForm, ExportLink } from "@/components/app/export-controls";

describe("export controls", () => {
  it("links to a download", () => {
    render(<ExportLink href="/api/x?from=1" label="Export Pis" />);

    const link = screen.getByRole("link", { name: "Export Pis" });
    expect(link.getAttribute("href")).toBe("/api/x?from=1");
    expect(link.hasAttribute("download")).toBe(true);
  });

  it("asks for From and To and sends them to the report", () => {
    const { container } = render(
      <ExportForm action="/api/x" label="Export outages" from="2026-09-01" to="2026-09-30" />,
    );

    const form = container.querySelector("form")!;
    expect(form.getAttribute("action")).toBe("/api/x");
    expect(form.getAttribute("method")).toBe("get");
    const from = screen.getByLabelText<HTMLInputElement>("From");
    const to = screen.getByLabelText<HTMLInputElement>("To");
    expect([from.name, from.value]).toEqual(["from", "2026-09-01"]);
    expect([to.name, to.value]).toEqual(["to", "2026-09-30"]);
    expect(screen.getByRole("button", { name: "Export outages" }).getAttribute("type")).toBe("submit");
  });
});
