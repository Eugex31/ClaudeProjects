"use client";

import * as React from "react";

import {
  removeScreen,
  setScreenBreaks,
  setScreenHours,
  setScreenNetwork,
  setScreenTrivia,
} from "@/app/(app)/screens/actions";
import { usePageOrganizationId } from "@/components/app/page-organization";
import { RemoveButton } from "@/components/app/remove-button";
import { ScreenContentSourceDialog } from "@/components/app/screens/screen-content-source-dialog";
import { ScreenEditDialog, type ScreenPlace } from "@/components/app/screens/screen-edit-dialog";
import { ScreenHoursButton } from "@/components/app/screens/screen-hours";
import { ScreenPreviewDialog } from "@/components/app/screens/screen-preview-dialog";
import { StatusDot } from "@/components/app/status-dot";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { hoursLabel } from "@/lib/hours/week";
import { nowPlayingText, type ScreenRow } from "@/lib/screens/rows";

interface NamedRow {
  id: string;
  name: string;
}

export interface ScreenDetailProps {
  screen: ScreenRow;
  locations: ScreenPlace[];
  playlists: NamedRow[];
  canvases: NamedRow[];
  canUpdate: boolean;
  canRemove: boolean;
  /** LyneSign's team, who alone switch network campaigns. */
  canSwitchCampaigns: boolean;
}

/** Canvas first, to match `resolveScreenContent`, which checks the canvas tier
 * before the base playlist. The two ids are meant to be mutually exclusive; if a
 * legacy row still carries both, the label names the one the screen actually
 * plays. */
function contentSourceLabel(screen: ScreenRow): string {
  if (screen.canvasId) return `Canvas: ${screen.canvasName ?? "Unknown"}`;
  if (screen.playlistId) return `Playlist: ${screen.playlistName ?? "Unknown"}`;
  return "None";
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[8rem_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {children}
        </dl>
      </CardContent>
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-body">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** One of a screen's switches, as a button to those who may change it. */
function OnOff({
  what,
  screenName,
  on,
  canChange,
  change,
}: {
  what: string;
  screenName: string;
  on: boolean;
  canChange: boolean;
  change: (on: boolean) => Promise<{ error?: string }>;
}) {
  const [switching, startSwitching] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  if (!canChange) return on ? "On" : "Off";

  function flip() {
    setError(null);
    startSwitching(async () => {
      const result = await change(!on);
      if (result?.error) setError(result.error);
    });
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={switching}
        aria-label={`Turn ${what} ${on ? "off" : "on"} for ${screenName}`}
        onClick={flip}
      >
        {on ? "On" : "Off"}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Everything about one screen, and every change that can be made to it. */
export function ScreenDetail({
  screen,
  locations,
  playlists,
  canvases,
  canUpdate,
  canRemove,
  canSwitchCampaigns,
}: ScreenDetailProps) {
  const organizationId = usePageOrganizationId();
  const [previewing, setPreviewing] = React.useState(false);
  const [changing, setChanging] = React.useState(false);
  const place = locations.find((location) => location.id === screen.locationId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {canUpdate ? <ScreenEditDialog screen={screen} locations={locations} /> : null}
        <Button variant="outline" size="sm" onClick={() => setPreviewing(true)}>
          Preview
        </Button>
        {canRemove ? (
          <RemoveButton
            name={screen.name}
            variant="outline"
            description="It leaves every list, campaign and schedule, and its player is disconnected. Past plays stay in Analytics."
            blocked={
              screen.piId
                ? "A LyneSign Pi is on this screen. Ask LyneSign to move it first."
                : undefined
            }
            onRemove={() => removeScreen(organizationId, screen.id)}
          />
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Screen">
          <Fact label="Status">
            <StatusDot status={screen.status} />
          </Fact>
          <Fact label="Last seen">{screen.lastSeen}</Fact>
          <Fact label="Pi ID">{screen.piId ?? "No Pi"}</Fact>
          <Fact label="Now playing">
            <div>{nowPlayingText(screen)}</div>
            {screen.lowSpace ? (
              <div className="text-xs text-amber-700 dark:text-amber-400">Low storage</div>
            ) : null}
          </Fact>
        </Section>

        <Section title="Location">
          <Fact label="Name">{screen.locationName}</Fact>
          <Fact label="Address">{place?.address}</Fact>
          <Fact label="Time zone">{place?.timeZone}</Fact>
          <Fact label="Working hours">{place?.hours}</Fact>
        </Section>

        <Section title="Content">
          <Fact label="Source">
            <div className="flex flex-wrap items-center gap-2">
              <span>{contentSourceLabel(screen)}</span>
              {canUpdate ? (
                <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
                  Change
                </Button>
              ) : null}
            </div>
          </Fact>
        </Section>

        <Section title="Settings">
          <Fact label="Screen hours">
            {canUpdate ? (
              <ScreenHoursButton
                screenName={screen.name}
                hours={screen.hours}
                onSave={(field) => setScreenHours(organizationId, screen.id, field)}
              />
            ) : (
              hoursLabel(screen.hours)
            )}
          </Fact>
          <Fact label="Weather">
            <OnOff
              what="weather"
              screenName={screen.name}
              on={screen.breaksEnabled}
              canChange={canUpdate}
              change={(on) => setScreenBreaks(organizationId, screen.id, on)}
            />
          </Fact>
          <Fact label="Trivia">
            <OnOff
              what="trivia"
              screenName={screen.name}
              on={screen.triviaEnabled}
              canChange={canUpdate}
              change={(on) => setScreenTrivia(organizationId, screen.id, on)}
            />
          </Fact>
          {canSwitchCampaigns ? (
            <Fact label="Network campaigns">
              <OnOff
                what="network campaigns"
                screenName={screen.name}
                on={screen.networkEnabled}
                canChange
                change={(on) => setScreenNetwork(organizationId, screen.id, on)}
              />
            </Fact>
          ) : null}
        </Section>
      </div>

      <ScreenPreviewDialog
        open={previewing}
        onOpenChange={setPreviewing}
        screenId={screen.id}
        screenName={screen.name}
      />
      {canUpdate ? (
        <ScreenContentSourceDialog
          open={changing}
          onOpenChange={setChanging}
          screen={{
            id: screen.id,
            name: screen.name,
            playlistId: screen.playlistId,
            canvasId: screen.canvasId,
          }}
          playlists={playlists}
          canvases={canvases}
        />
      ) : null}
    </div>
  );
}
