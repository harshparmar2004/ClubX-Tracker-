"use client";

import { emitToast } from "@/components/ui/ToastProvider";

/**
 * Copies text reliably in both HTTPS/localhost (`navigator.clipboard`) AND
 * non-HTTPS LAN URLs (`http://192.168.x.x:3000` via textarea `execCommand` fallback).
 */
export async function copyTextToClipboard(
  text: string,
  successMessage?: string
): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      if (successMessage) emitToast(successMessage, "success");
      return true;
    }
  } catch {
    // Fall through to legacy textarea fallback
  }

  try {
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        if (successMessage) emitToast(successMessage, "success");
        return true;
      }
    }
  } catch {
    // ignore
  }

  emitToast("Could not copy to clipboard — please allow clipboard access", "error");
  return false;
}
