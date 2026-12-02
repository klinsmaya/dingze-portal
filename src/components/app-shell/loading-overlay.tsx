"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { LoadingState } from "@/components/app-shell/loading-state";

interface LoadingOverlayProps extends React.HTMLAttributes<HTMLDivElement> {
  loading?: boolean;
  children: React.ReactNode;
}

export const LoadingOverlay = React.forwardRef<
  HTMLDivElement,
  LoadingOverlayProps
>(({ className, loading = false, children, ...props }, ref) => {
  return (
    <div className="relative" ref={ref} {...props}>
      {children}
      <div
        aria-hidden={!loading || undefined}
        className={cn(
          "absolute inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-[1px] transition-opacity duration-(--duration-fast) ease-(--ease-out)",
          loading ? "opacity-100" : "pointer-events-none opacity-0",
          className
        )}
      >
        {loading ? <LoadingState /> : null}
      </div>
    </div>
  );
});
LoadingOverlay.displayName = "LoadingOverlay";
