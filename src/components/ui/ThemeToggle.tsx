"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

const STORAGE_KEY = "pagetracker-theme";
const THEME_EVENT = "pagetracker-theme-change";

function readActiveTheme(): ThemeMode {
  if (typeof document === "undefined") return "dark";
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

function applyTheme(next: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  // Suppress CSS color/background transitions during theme flip so all cards,
  // buttons, inputs, and links switch atomically with zero desynced frames.
  root.classList.add("theme-switching");
  root.dataset.theme = next;
  // Force synchronous style recalculation while transitions are suppressed
  void window.getComputedStyle(root).backgroundColor;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      root.classList.remove("theme-switching");
    });
  });
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVENT, { detail: next }));
}

export function ThemeToggle({
  variant = "segmented",
  className = "",
}: {
  variant?: "segmented" | "icon";
  className?: string;
}) {
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTheme(readActiveTheme());
    setMounted(true);

    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<ThemeMode>).detail;
      if (detail === "light" || detail === "dark") setTheme(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === "light" || e.newValue === "dark")) {
        document.documentElement.dataset.theme = e.newValue;
        setTheme(e.newValue);
      }
    };

    window.addEventListener(THEME_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const current: ThemeMode = mounted ? theme : "dark";

  if (variant === "icon") {
    const next: ThemeMode = current === "dark" ? "light" : "dark";
    return (
      <button
        type="button"
        onClick={() => applyTheme(next)}
        aria-label={`Switch to ${next} mode`}
        title={`Switch to ${next} mode`}
        className={`btn-secondary-dark inline-flex h-8 w-8 items-center justify-center rounded-lg ${className}`}
      >
        {current === "dark" ? (
          <Sun className="h-3.5 w-3.5 text-warning" />
        ) : (
          <Moon className="h-3.5 w-3.5 text-primary" />
        )}
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Theme mode"
      className={`seg-group grid grid-cols-2 gap-0.5 ${className}`}
    >
      <button
        type="button"
        onClick={() => applyTheme("light")}
        aria-pressed={current === "light"}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
          current === "light" ? "seg-item-active" : "seg-item"
        }`}
      >
        <Sun
          className={`h-3.5 w-3.5 shrink-0 ${
            current === "light" ? "text-primary" : "text-fg-subtle"
          }`}
        />
        Light
      </button>
      <button
        type="button"
        onClick={() => applyTheme("dark")}
        aria-pressed={current === "dark"}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
          current === "dark" ? "seg-item-active" : "seg-item"
        }`}
      >
        <Moon
          className={`h-3.5 w-3.5 shrink-0 ${
            current === "dark" ? "text-primary" : "text-fg-subtle"
          }`}
        />
        Dark
      </button>
    </div>
  );
}
