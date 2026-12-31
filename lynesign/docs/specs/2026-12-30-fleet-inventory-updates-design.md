# Fleet: inventory and remote update

Date: 2026-12-30. Status: approved 2026-12-30.

Items marked **(my call)** were not discussed. Change any of them.

## Why

LyneSign owns every Raspberry Pi and TV, prepares each Pi and ships it to a customer, where it
sits on a network LyneSign cannot reach. Today a Pi can only be updated by someone on that
network. Before the first one ships, the LyneSign team needs to know what it owns, where it is
and what it runs, and to update and restart it from Admin.

Order agreed: this first, then dashboard, down alerts and report exports, then network
campaigns, trivia and local events.

## Goals

- A list in Admin of every Pi: how many, which customer and location, software version,
  health, last seen.
- A list in Admin of every TV LyneSign owns, and which Pi it is with.
- Publish a new player version from Admin and have Pis install it, safely.
- Restart the player or the Pi from Admin.
- A shipped Pi can be moved to another screen without anyone touching it.
- On site, a LyneSign installer or the customer, following instructions, connects the Pi to the
  Wi-Fi and enters its license code. From then on LyneSign manages it.
- Shipped Pis are secure.

## Not in this piece

Dashboard, down alerts and report exports (next piece). A remote screen view or command line
inside LyneSign (Raspberry Pi Connect does both). Upgrading to a new major Raspberry Pi OS.
Setting up Wi-Fi from a phone. Billing for hardware. Devices other than Raspberry Pi 4 and 5. Changes to what customers see.

## What would make it a failure

- A shipped Pi that can no longer be reached or updated without a visit.
- An update that leaves a screen black, including one interrupted by a power cut.
- A screen interrupted during business hours by an update.
- A Pi running software that LyneSign did not sign.
- A customer's screen stopping because something in this feature failed.

## Constraints

- The Pi only connects out to LyneSign. Nothing is opened on the customer's network.
- A Pi keeps playing as it does today when the internet or LyneSign is unreachable.
- One build for Pi 4 and Pi 5. The Pi 4 has no clock battery, so nothing may depend on its clock
  being right just after a start.
- Player program updates and commands work without Raspberry Pi Connect.

## Approaches

1. **Inventory and updates in LyneSign, Raspberry Pi Connect for hands-on work. Chosen.** One
   place for everything, works with the current OS and player. The most to build.
2. **Raspberry Pi Connect for updates too.** Less to build. Its documentation mentions no
   rollback and no online status.
3. **balena.** Ruled out: not to be used.

## The Pi has its own identity

Today a Pi is known only through the customer's screen it is paired with: delete the screen and
LyneSign loses the Pi. Each Pi now has its own key, separate from any screen.

- **Enrolling.** The team creates a one-time license code in Admin. It is typed into the Pi on
  site, after the Wi-Fi is connected. The Pi receives its device key and shows as online in
  Admin. A code stays valid until it is used or cancelled **(my call)**.
- **Assigning.** In Admin, the team gives the Pi a customer, a location and a screen: a new one
  (it counts against the customer's plan) or an existing one. The Pi picks this up on its next
  check-in and starts playing. The team can also choose this when creating the code, so the Pi
  starts playing as soon as the code is entered **(my call)**.
- **Unassigned** Pis show a waiting screen with their serial number, and still receive updates
  and commands.
- **Moving and replacing.** Assigning a screen that another Pi holds moves the screen to the new
  Pi. If a customer deletes a screen, its Pi becomes unassigned and stays manageable.
- **Retiring** a Pi revokes its key. It can no longer check in or play.
- **The Pi already running** gets the new player once by hand, and the team gives the install
  script a code at the same time. It keeps the screen it is paired with. No Pi can enroll
  without a code from Admin **(my call)**.
- Pairing with a customer's screen code keeps working as today for anything not enrolled. If a
  customer asks for a new pairing code on a screen a LyneSign Pi holds, the Pi keeps playing it
  until another device actually pairs with that code **(my call)**.

## Setting up on site

A Pi arrives with the player installed. With a keyboard plugged in, its setup screen asks for:

1. The Wi-Fi network, picked from a list, and its password. Skipped when a network cable is in.
2. The license code.

The server address is already filled in. If the Wi-Fi later changes, someone on site plugs in a
keyboard and opens the same screen again with a key press, which works only while the Pi has no
connection. Content already on the card keeps playing until then. LyneSign ships a small
keyboard with each Pi, or the site uses its own **(my call)**.

## Check-in

Every minute an enrolled Pi reports to LyneSign and receives in reply its assigned screen, any
command waiting and any release it should install. Content sync and play records work as they do
now.

It reports: serial number, model, OS version, player version, how long it has been running,
temperature, low-power and overheating flags, free space, network type and local address, and
the TV on its HDMI port (maker, model, resolution, as far as the TV says).

## Admin pages

- **Devices:** totals (all, online, offline, in stock, retired), then a list with serial, tag,
  customer, location, screen, player version, last seen and status. Filter by customer, status
  and version.
- **One device:** its latest report, assignment, TV, notes, history, and the actions: assign,
  restart player, restart Pi, install a release, retire.
- **TVs:** entered by hand: maker, model, size, serial number, note, and the Pi it is with. The
  device page shows what the TV itself reports beside it.
- **Releases:** upload, and send to chosen Pis or to all.

Who may do what **(my call)**: all team members see devices; Owners and Managers assign,
restart and edit; only Owners publish releases. Every change is audited. Customers never see any
of this.

## Updates

- **Building a release.** A command on the team's computer builds the player and signs it. The
  signing key never goes to the server or the repository. The team uploads the signed file in
  Admin. LyneSign checks the signature before accepting it.
- **Rolling out.** Send it to a few Pis first, then to all **(my call: two separate actions, not
  automatic)**.
- **When.** Between 2 and 4 in the morning where the screen is. Unassigned Pis, and any Pi you
  choose "install now" for, install at once **(my call)**. A location needs a real time zone,
  not the untouched default, before a Pi can be assigned there. The Pi takes that time zone, so
  its clock and its night-time restarts are right after a move.
- **On the Pi.** A small helper with administrator rights checks the signature itself, installs
  the new version beside the old one and switches to it. It can do only four things: install a
  signed release, set the time zone, join a Wi-Fi network and restart the Pi.
- **Rollback.** The new version must show its page and check in within 10 minutes of having the
  internet. If it does not, or the Pi loses power before it does and it then fails to, the old
  version comes back and Admin shows the update as failed. A Pi never retries a failed release
  by itself.
- **What a release contains.** The player program, its page, the browser start script and the
  desktop background. The boot splash screen is set at the bench, because a power cut while
  changing it could stop the Pi booting. The helper and system settings are changed over
  Raspberry Pi Connect.

## Commands

Restart player and restart Pi. A command not collected within 15 minutes is dropped, so a Pi
that comes back days later does not restart unexpectedly **(my call)**.

## Security

- Each Pi has its own key, readable only by the player, and it can be revoked.
- Releases are signed; the Pi trusts only LyneSign's key.
- An enrolled Pi talks to LyneSign over HTTPS only, except on a local test network.
- A shipped Pi has SSH off and its own desktop password. Raspberry Pi Connect is the way in.
- Debian security updates and Chromium install by themselves, restarting at night if needed.
  Kernel and firmware updates are done over Connect, after trying them on a test Pi, because
  they cannot be rolled back **(my call)**.

## Raspberry Pi Connect

LyneSign's own Connect organisation, at $0.50 per device per month. The team signs each Pi into
it at the bench with a single-use key and names it after the serial number. LyneSign does not
talk to Connect. Someone on the team has to sign up and add billing.

## Proven on the real Pi before it is done

An update installs; a deliberately broken release rolls back; pulling the power during an
update leaves a working player; a Pi with no network is set up on the TV alone, Wi-Fi and
license code; the Pi installed today enrolls;
moving a Pi to another screen changes what it shows.

## Left to the builder

Data model, endpoint shapes, how the helper is triggered, the release file format and version
numbering, and page layout in the existing Admin style.
