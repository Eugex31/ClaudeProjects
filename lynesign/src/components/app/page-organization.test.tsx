/**
 * Each form that creates something tells its action which organization the page
 * was drawn for, so the server can refuse one left open from another.
 */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import { PageOrganizationProvider } from "@/components/app/page-organization";
import { NewCanvasDialog } from "@/components/app/canvas/new-canvas-dialog";
import { InviteMemberDialog } from "@/components/app/invite-member-dialog";
import { LocationForm } from "@/components/app/location-form";
import { AddWebContentDialog } from "@/components/app/media/add-web-content-dialog";
import { NewFolderDialog } from "@/components/app/media/new-folder-dialog";
import { NewPlaylistDialog } from "@/components/app/playlists/new-playlist-dialog";
import { createCanvas } from "@/app/(app)/canvas/actions";
import { createLocation, updateLocation } from "@/app/(app)/locations/actions";
import { createFolder, createWebContent } from "@/app/(app)/media/actions";
import { createPlaylist } from "@/app/(app)/playlists/actions";
import { inviteMember } from "@/app/(app)/users/actions";

vi.mock("@/app/(app)/canvas/actions", () => ({ createCanvas: vi.fn(async () => ({ id: "c1" })) }));
vi.mock("@/app/(app)/locations/actions", () => ({
  zipTimeZone: vi.fn().mockResolvedValue("America/New_York"),
  createLocation: vi.fn(async () => ({})),
  updateLocation: vi.fn(async () => ({})),
}));
vi.mock("@/app/(app)/media/actions", () => ({
  createFolder: vi.fn(async () => ({})),
  createWebContent: vi.fn(async () => ({})),
}));
vi.mock("@/app/(app)/playlists/actions", () => ({ createPlaylist: vi.fn(async () => ({ id: "p1" })) }));
vi.mock("@/app/(app)/users/actions", () => ({ inviteMember: vi.fn(async () => ({ ok: true })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeAll(() => {
  const proto = window.Element.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView = vi.fn();
  proto.hasPointerCapture = vi.fn(() => false);
  proto.releasePointerCapture = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
});

/** Opens the dialog, fills in its text fields and submits it. */
async function submit(dialog: React.ReactNode, fields: Record<string, string>) {
  render(<PageOrganizationProvider organizationId="o1">{dialog}</PageOrganizationProvider>);
  fireEvent.click(screen.getByRole("button"));
  for (const [label, value] of Object.entries(fields)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  await act(async () => {
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  });
}

describe("a form drawn for an organization", () => {
  it.each([
    ["new folder", <NewFolderDialog key="d" parentId={null} />, { Name: "Menus" }, createFolder],
    [
      "web content",
      <AddWebContentDialog key="d" />,
      { Name: "Menu", URL: "https://example.test/" },
      createWebContent,
    ],
    ["new playlist", <NewPlaylistDialog key="d" />, { Name: "Lobby" }, createPlaylist],
    ["new canvas", <NewCanvasDialog key="d" />, { Name: "Wall" }, createCanvas],
    ["location", <LocationForm key="d" parents={[]} />, { Name: "Lobby" }, createLocation],
    ["invitation", <InviteMemberDialog key="d" />, { Email: "new@example.test" }, inviteMember],
  ])("%s sends it with the submission", async (_name, dialog, fields, action) => {
    await submit(dialog, fields);

    expect(vi.mocked(action as () => unknown).mock.calls).toEqual([["o1", expect.anything()]]);
  });
});

describe("the form that edits a location", () => {
  it("is prefilled and names the organization and the location", async () => {
    const location = {
      id: "l1",
      name: "Lobby",
      parentId: null,
      addressLine1: null,
      postalCode: "33880",
      city: "Winter Haven",
      region: "FL",
      countryCode: "US",
      timeZone: "America/New_York",
      locale: "en-US",
      hours: null,
    };
    const parents = [
      { id: "l1", name: "Lobby" },
      { id: "l2", name: "HQ" },
    ];
    await submit(<LocationForm parents={parents} location={location} />, {});

    const [[organizationId, locationId, sent]] = vi.mocked(updateLocation).mock.calls;
    expect([organizationId, locationId]).toEqual(["o1", "l1"]);
    expect(Object.fromEntries(sent)).toEqual({
      name: "Lobby",
      parentId: "",
      addressLine1: "",
      postalCode: "33880",
      city: "Winter Haven",
      region: "FL",
      locale: "en-US",
      hours: "",
    });
    expect(createLocation).not.toHaveBeenCalled();
  });
});
