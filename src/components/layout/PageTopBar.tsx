"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface PageTopBarContextValue {
  portalEl: HTMLDivElement | null;
  activeOwners: string[];
  registerOwner: (id: string) => void;
  unregisterOwner: (id: string) => void;
}

const PageTopBarContext = createContext<PageTopBarContextValue | null>(null);

export function PageTopBarProvider({
  portalEl,
  children,
}: {
  portalEl: HTMLDivElement | null;
  children: ReactNode;
}) {
  const [activeOwners, setActiveOwners] = useState<string[]>([]);

  const registerOwner = useCallback((id: string) => {
    setActiveOwners((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const unregisterOwner = useCallback((id: string) => {
    setActiveOwners((prev) => prev.filter((item) => item !== id));
  }, []);

  const value = useMemo<PageTopBarContextValue>(
    () => ({
      portalEl,
      activeOwners,
      registerOwner,
      unregisterOwner,
    }),
    [portalEl, activeOwners, registerOwner, unregisterOwner]
  );

  return (
    <PageTopBarContext.Provider value={value}>
      {children}
    </PageTopBarContext.Provider>
  );
}

export function useHasPageTopBar() {
  const ctx = useContext(PageTopBarContext);
  return Boolean(ctx && ctx.activeOwners.length > 0);
}

/**
 * Renders the page's title, optional badges/subtitle, and right-hand action
 * controls inside the unified 64px sticky top bar in AppShell so its bottom
 * divider aligns flush with the ClubX Tracker sidebar header across every screen.
 */
export function PageHeaderBar({
  title,
  badges,
  subtitle,
  actions,
  leading,
}: {
  title: string;
  badges?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
}) {
  const ctx = useContext(PageTopBarContext);
  const ownerId = useId();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!ctx) return;
    ctx.registerOwner(ownerId);
    return () => {
      ctx.unregisterOwner(ownerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.registerOwner, ctx?.unregisterOwner, ownerId]);

  const content = (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-2 px-4 py-2.5 sm:px-6 lg:min-h-[63px] lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:px-7 lg:py-1.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {leading && <div className="shrink-0">{leading}</div>}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display truncate text-[16px] font-semibold leading-tight tracking-tight text-fg sm:text-[17px]">
              {title}
            </h1>
            {badges}
          </div>
          {subtitle && (
            <p className="mt-0.5 truncate text-[11.5px] leading-snug text-fg-muted">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {actions}
        </div>
      )}
    </div>
  );

  if (mounted && ctx?.portalEl) {
    return createPortal(content, ctx.portalEl);
  }

  // Fallback before hydration / outside AppShell
  return (
    <div className="glow-edge-b -mx-4 -mt-5 mb-4 border-b border-border bg-surface sm:-mx-6 lg:-mx-7 lg:-mt-6 lg:mb-5">
      {content}
    </div>
  );
}
