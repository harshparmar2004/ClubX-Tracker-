"use client";

import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

export function ModalDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  widthClass = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-backdrop backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`popover-surface relative z-10 flex h-full w-full ${widthClass} flex-col border-l border-border-strong bg-surface-2`}
      >
        <div className="glow-edge-b flex items-start justify-between border-b border-border bg-surface px-5 py-3.5">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[11px] text-fg-muted">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 text-fg">
          {children}
        </div>
      </div>
    </div>
  );
}
