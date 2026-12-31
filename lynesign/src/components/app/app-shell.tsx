"use client";

import * as React from "react";
import { LogOut, Menu } from "lucide-react";

import { signOutAction } from "@/app/(auth)/actions";
import type { NavItem } from "@/lib/nav";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { NavSidebar } from "@/components/app/nav-sidebar";
import { OrgSwitcher, type OrgSwitcherOrg } from "@/components/app/org-switcher";

export interface AppShellUser {
  email: string;
}

export interface AppShellProps {
  nav: NavItem[];
  orgs: OrgSwitcherOrg[];
  /** Omitted in the platform admin area, which belongs to no organization. */
  activeOrgId?: string;
  user: AppShellUser;
  /** A notice that stays above the header, such as the support visit one. */
  banner?: React.ReactNode;
  children: React.ReactNode;
}

function Logo() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/logo.png" alt="LyneSign" width={600} height={478} className="mx-auto h-24 w-auto" />
  );
}

function UserMenu({ email }: { email: string }) {
  const initial = email.charAt(0).toUpperCase() || "U";
  const signOutForm = React.useRef<HTMLFormElement>(null);
  return (
    <DropdownMenu>
      {/* Outside the menu: choosing an item removes the menu's content at once,
          and a browser will not submit a form that has left the page. */}
      <form ref={signOutForm} action={signOutAction} hidden />
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account menu">
          <span className="flex size-7 items-center justify-center rounded-full bg-navy text-xs font-semibold text-white">
            {initial}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate font-normal text-body">
          {email}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => signOutForm.current?.requestSubmit()}>
          <LogOut className="size-4 shrink-0" aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The authenticated app frame: a fixed navy-hairline sidebar on `lg+`, a top bar
 * with a `Sheet` drawer below `lg`, and a header carrying the org switcher and
 * the account menu. All chrome is client-side; `children` is server-rendered
 * page content passed straight through.
 */
export function AppShell({ nav, orgs, activeOrgId, user, banner, children }: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  return (
    <div className="min-h-screen bg-canvas">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-hairline bg-surface px-4 py-5 lg:flex">
        <div className="px-2">
          <Logo />
        </div>
        <div className="mt-6 flex-1 overflow-y-auto">
          <NavSidebar items={nav} />
        </div>
      </aside>

      <div className="lg:pl-60">
        <div className="sticky top-0 z-20">
          {banner}
          <header className="flex h-14 items-center gap-3 border-b border-hairline bg-surface/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="lg:hidden"
                  aria-label="Open navigation"
                >
                  <Menu className="size-5" aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-0">
                <SheetHeader className="p-0">
                  <SheetTitle className="px-4 pt-4">
                    <Logo />
                  </SheetTitle>
                </SheetHeader>
                <div className="min-h-0 overflow-y-auto px-3 pb-4">
                  <NavSidebar items={nav} onNavigate={() => setDrawerOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>

            <div className="flex flex-1 items-center gap-3">
              {activeOrgId ? (
                <OrgSwitcher orgs={orgs} activeOrgId={activeOrgId} />
              ) : (
                <span className="text-sm font-medium text-ink">Platform admin</span>
              )}
            </div>

            <UserMenu email={user.email} />
          </header>
        </div>

        <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
