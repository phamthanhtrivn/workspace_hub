"use client";

import React from "react";
import { getLoginRedirectPath } from "@/features/auth/utils/auth-redirect";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { WorkspaceLogo } from "@/components/common/workspace-logo";

interface SharedHeaderProps {
  isLoggedIn: boolean;
}

export function SharedHeader({ isLoggedIn }: SharedHeaderProps) {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3.5 sm:px-6 sm:py-4.5">
      <Link href="/" className="flex min-w-0 items-center gap-2">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-panel bg-primary font-semibold text-primary-foreground">
          <WorkspaceLogo alt="" className="size-9" />
        </div>
        <span className="truncate text-sm font-semibold tracking-tight text-foreground">WorkspaceHub</span>
      </Link>
      {isLoggedIn ? (
        <Link
          href="/documents"
          className="shrink-0 whitespace-nowrap rounded-panel border border-border px-3.5 py-2 text-xs font-semibold text-muted-foreground transition-all hover:bg-background sm:px-4 sm:py-2.5"
        >
          Open workspace
        </Link>
      ) : (
        <Link
          href={getLoginRedirectPath(pathname)}
          className="shrink-0 whitespace-nowrap rounded-panel bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-all hover:bg-primary sm:px-4 sm:py-2.5"
        >
          Sign in
        </Link>
      )}
    </header>
  );
}
