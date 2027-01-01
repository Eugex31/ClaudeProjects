import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ExportDialog } from "@/components/app/export-dialog";

const show = () =>
  render(
    <ExportDialog label="Export Pis" action="/api/admin/export/devices" columns={["Pi ID", "Status"]}>
      <label>
        Organization
        <select name="organization">
          <option value="">All organizations</option>
        </select>
      </label>
    </ExportDialog>,
  );

const open = () => fireEvent.click(screen.getByRole("button", { name: "Export Pis" }));
const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const download = () => screen.getByRole<HTMLButtonElement>("button", { name: "Download" });

describe("ExportDialog", () => {
  it("sends the filters and every column, until one is unticked", () => {
    show();
    open();

    const form = download().closest("form")!;
    expect(form.getAttribute("action")).toBe("/api/admin/export/devices");
    expect(form.getAttribute("method")).toBe("get");
    expect(within(form).getByLabelText("Organization")).toBeDefined();
    expect(new FormData(form).getAll("column")).toEqual(["Pi ID", "Status"]);

    fireEvent.click(box("Status"));
    expect(new FormData(form).getAll("column")).toEqual(["Pi ID"]);
  });

  it("will not download a file with no columns, and starts afresh when reopened", () => {
    show();
    open();

    fireEvent.click(box("Pi ID"));
    fireEvent.click(box("Status"));
    expect(download().disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    open();
    expect(box("Pi ID").checked).toBe(true);
    expect(download().disabled).toBe(false);
  });
});
