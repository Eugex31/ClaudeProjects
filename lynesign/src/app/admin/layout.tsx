import { requirePlatform } from "@/lib/auth/context";
import { platformCan } from "@/lib/platform/permissions";
import { AppShell } from "@/components/app/app-shell";

/**
 * Frame for the platform admin area, which belongs to no organization: the app
 * shell without the organization switcher. The pages' reads and actions guard
 * themselves; this guard keeps the chrome from anyone else.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePlatform("org.view");

  return (
    <AppShell
      nav={[
        ...(platformCan(user.platformRole, "devices.view")
          ? [{ href: "/admin/dashboard", label: "Dashboard", icon: "dashboard" }]
          : []),
        { href: "/admin", label: "Organizations", icon: "organizations" },
        ...(platformCan(user.platformRole, "team.manage")
          ? [{ href: "/admin/team", label: "Team", icon: "users" }]
          : []),
        ...(platformCan(user.platformRole, "breaks.manage")
          ? [
              { href: "/admin/breaks", label: "Breaks", icon: "campaigns" },
              { href: "/admin/trivia", label: "Trivia", icon: "trivia" },
            ]
          : []),
        ...(platformCan(user.platformRole, "network.manage")
          ? [{ href: "/admin/network", label: "Network campaigns", icon: "network" }]
          : []),
        ...(platformCan(user.platformRole, "devices.view")
          ? [
              { href: "/admin/locations", label: "Locations", icon: "locations" },
              { href: "/admin/devices", label: "Devices", icon: "devices" },
              { href: "/admin/tvs", label: "TVs", icon: "tvs" },
              { href: "/admin/releases", label: "Releases", icon: "releases" },
            ]
          : []),
      ]}
      orgs={[]}
      user={{ email: user.email }}
    >
      {children}
    </AppShell>
  );
}
