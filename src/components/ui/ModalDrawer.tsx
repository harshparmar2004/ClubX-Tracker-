"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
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
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={prefersReduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-backdrop backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={prefersReduced ? false : { x: "100%", opacity: 0.85 }}
            animate={{ x: 0, opacity: 1 }}
            exit={prefersReduced ? undefined : { x: "100%", opacity: 0.85 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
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
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
