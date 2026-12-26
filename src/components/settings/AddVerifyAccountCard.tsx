"use client";

import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FlaskConical,
  Hash,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  User,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { type CSSProperties, type FormEvent, useEffect, useState } from "react";
import { formatDateShort, formatNumber } from "@/lib/format";
import type { AccountPermissionsReport } from "@/lib/instagram/types";

interface TargetPagePreset {
  id: string;
  city_name: string;
  owner_label: string;
  ig_user_id: string | null;
  username: string | null;
}

interface VerifySaveResponse {
  ok: boolean;
  testOnly: boolean;
  page?: {
    id: string;
    city_name: string;
    owner_label: string;
    username: string | null;
    ig_user_id: string | null;
  };
  verified: {
    user_id: string;
    username: string;
    account_type: string;
    followers_count: number | null;
    token_kind: string;
    never_expires: boolean;
    expires_at: string | null;
    encryption: string;
    assigned_accounts?: Array<{
      id: string;
      username: string;
      followers_count: number | null;
    }>;
  };
  permissions: AccountPermissionsReport;
  initialSync?: {
    ok: boolean;
    storiesSeen: number;
    storiesNew: number;
    mediaFetched: number;
    reelsSnapshotted: number;
    error: string | null;
  } | null;
  error?: string;
}

export function AddVerifyAccountCard({
  presetPage,
  onClearPreset,
  onSaved,
}: {
  presetPage: TargetPagePreset | null;
  onClearPreset: () => void;
  onSaved: () => Promise<void>;
}) {
  const [cityName, setCityName] = useState("");
  const [ownerLabel, setOwnerLabel] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [showToken, setShowToken] = useState(false);

  const [busyMode, setBusyMode] = useState<"test" | "save" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<VerifySaveResponse | null>(null);

  useEffect(() => {
    if (presetPage) {
      setCityName(presetPage.city_name);
      setOwnerLabel(presetPage.owner_label || "");
      setIgUserId(presetPage.ig_user_id || "");
      setAccessToken("");
      setShowToken(false);
      setErrorMsg(null);
      setResult(null);
    }
  }, [presetPage]);

  const submit = async (testOnly: boolean) => {
    const cleanToken = accessToken.trim();
    if (!cleanToken) {
      setErrorMsg("Paste the page's Meta / Instagram access token first.");
      return;
    }
    if (!testOnly && !cityName.trim()) {
      setErrorMsg("Enter the Page Name / City before saving.");
      return;
    }
    if (!testOnly && !ownerLabel.trim()) {
      setErrorMsg("Enter the name of the person handling this page.");
      return;
    }

    setBusyMode(testOnly ? "test" : "save");
    setErrorMsg(null);
    setResult(null);

    try {
      const res = await fetch("/api/instagram/manual-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId: presetPage?.id || undefined,
          cityName: cityName.trim(),
          ownerLabel: ownerLabel.trim(),
          igUserId: igUserId.trim() || undefined,
          accessToken: cleanToken,
          exchangeForLongLived: true,
          testOnly,
          autoSync: !testOnly,
        }),
      });
      const data = (await res.json()) as VerifySaveResponse;
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Token verification failed.");
      }

      setResult(data);
      if (data.verified?.user_id && !igUserId.trim()) {
        setIgUserId(data.verified.user_id);
      }

      if (!testOnly) {
        setAccessToken("");
        setShowToken(false);
        if (!presetPage) {
          setCityName("");
          setOwnerLabel("");
          setIgUserId("");
        } else {
          onClearPreset();
        }
        await onSaved();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to verify access token."
      );
    } finally {
      setBusyMode(null);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(false);
  };

  const trimmedToken = accessToken.trim();
  const isUnified = trimmedToken.startsWith("EAA");
  const isClassicIg = trimmedToken.startsWith("IG");

  // Mask token visually with CSS instead of type="password" so browser password managers
  // NEVER autofill login email/password into IG Account ID & Access Token fields.
  const maskedTokenStyle: CSSProperties = showToken
    ? {}
    : ({ WebkitTextSecurity: "disc" } as CSSProperties);

  const canTest = busyMode === null && trimmedToken.length > 0;
  const canSave =
    busyMode === null &&
    trimmedToken.length > 0 &&
    cityName.trim().length > 0 &&
    ownerLabel.trim().length > 0;

  return (
    <section className="card-surface overflow-hidden">
      {/* Top Header Band */}
      <div className="glow-edge-b flex flex-col gap-3 border-b border-border bg-surface-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-fg">
                {presetPage
                  ? `Update & Verify Token — ${presetPage.city_name}`
                  : "Connect & Verify Instagram Page"}
              </h2>
              {presetPage && (
                <button
                  type="button"
                  onClick={() => {
                    onClearPreset();
                    setCityName("");
                    setOwnerLabel("");
                    setIgUserId("");
                    setAccessToken("");
                    setErrorMsg(null);
                    setResult(null);
                  }}
                  className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                >
                  <X className="h-3 w-3" />
                  Cancel Edit
                </button>
              )}
            </div>
            <p className="mt-0.5 text-xs text-fg-muted">
              Assign a handler, verify the Meta access token live, encrypt it server-side, and merge the page into all trackers immediately.
            </p>
          </div>
        </div>

        <div className="glow-chip-success inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-full border border-success-border bg-success-soft px-3 py-1 text-[11px] font-semibold text-success sm:self-center">
          <Lock className="h-3 w-3" />
          AES-256-GCM Encrypted Vault
        </div>
      </div>

      {/* Main Structured Form Body */}
      <form onSubmit={handleFormSubmit} autoComplete="off">
        <div className="space-y-3.5 p-5">
          {/* Step 1: Page & Handler Assignment */}
          <div className="glow-border glow-1 rounded-xl border border-border bg-surface-2 p-4">
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-strong text-[10.5px] font-bold text-on-accent">
                1
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                Page &amp; Handler Assignment
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {/* Person Handling Page */}
              <div>
                <label
                  htmlFor="pt-owner-label"
                  className="mb-1.5 flex items-center justify-between text-xs font-semibold text-fg"
                >
                  <span>Person Handling Page</span>
                  <span className="text-[10.5px] font-medium text-danger">
                    Required
                  </span>
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                  <input
                    id="pt-owner-label"
                    name="pt_handler_name"
                    type="text"
                    required
                    autoComplete="off"
                    value={ownerLabel}
                    onChange={(e) => setOwnerLabel(e.target.value)}
                    placeholder="e.g. Harsh Parmar"
                    className="input-dark w-full rounded-lg py-2 pl-9 pr-3 text-xs"
                  />
                </div>
              </div>

              {/* Page Name / City */}
              <div>
                <label
                  htmlFor="pt-city-name"
                  className="mb-1.5 flex items-center justify-between text-xs font-semibold text-fg"
                >
                  <span>Page Name / City</span>
                  <span className="text-[10.5px] font-medium text-danger">
                    Required
                  </span>
                </label>
                <div className="relative">
                  <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                  <input
                    id="pt-city-name"
                    name="pt_page_city_title"
                    type="text"
                    required
                    autoComplete="off"
                    value={cityName}
                    onChange={(e) => setCityName(e.target.value)}
                    placeholder="e.g. Cult Mumbai or Austin"
                    className="input-dark w-full rounded-lg py-2 pl-9 pr-3 text-xs"
                  />
                </div>
              </div>

              {/* Instagram Account ID */}
              <div>
                <label
                  htmlFor="pt-ig-id"
                  className="mb-1.5 flex items-center justify-between text-xs font-semibold text-fg"
                >
                  <span>Instagram Account ID</span>
                  <span className="text-[10.5px] font-normal text-fg-subtle">
                    Optional &middot; auto-detected
                  </span>
                </label>
                <div className="relative">
                  <Hash className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                  <input
                    id="pt-ig-id"
                    name="pt_ig_numeric_id"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    value={igUserId}
                    onChange={(e) => setIgUserId(e.target.value)}
                    placeholder="e.g. 17841469864212473"
                    className="input-dark w-full rounded-lg py-2 pl-9 pr-3 font-mono text-xs placeholder:font-sans"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Dedicated Spacious Encrypted Token Vault Input */}
          <div className="glow-border glow-1 rounded-xl border border-border bg-surface-2 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-strong text-[10.5px] font-bold text-on-accent">
                  2
                </span>
                <label
                  htmlFor="pt-secret-token"
                  className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted"
                >
                  Meta / Instagram Secret Access Token
                </label>
              </div>

              <div className="flex items-center gap-2">
                {isUnified ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-success-border bg-success-soft px-2 py-0.5 text-[10.5px] font-semibold text-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Unified Login SUAT &middot; Never expires
                  </span>
                ) : isClassicIg ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[10.5px] font-semibold text-primary-light">
                    <CheckCircle2 className="h-3 w-3" />
                    Instagram Login Token &middot; 60-day auto-refresh
                  </span>
                ) : (
                  <span className="text-[11px] text-fg-muted">
                    Supports{" "}
                    <code className="rounded border border-border-strong bg-surface-3 px-1 py-0.5 font-mono text-[10.5px] text-fg">
                      EAA...
                    </code>{" "}
                    (Unified Login SUAT) &amp;{" "}
                    <code className="rounded border border-border-strong bg-surface-3 px-1 py-0.5 font-mono text-[10.5px] text-fg">
                      IGAA...
                    </code>
                  </span>
                )}
              </div>
            </div>

            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
              <input
                id="pt-secret-token"
                name="pt_meta_secret_token"
                type="text"
                required
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                style={maskedTokenStyle}
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Paste your page's Meta System-User (EAA...) or Instagram (IGAA...) access token here..."
                className="input-dark w-full rounded-lg py-2.5 pl-9 pr-28 font-mono text-xs placeholder:font-sans"
              />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                {trimmedToken.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccessToken("");
                      setErrorMsg(null);
                      setResult(null);
                    }}
                    className="rounded px-1.5 py-1 text-[10.5px] font-medium text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? "Hide token" : "Show token"}
                  className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-semibold"
                >
                  {showToken ? (
                    <>
                      <EyeOff className="h-3 w-3" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" />
                      Show
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-muted">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-success" />
                  Verified live before saving
                </span>
                <span>&middot;</span>
                <span>Encrypted server-side with AES-256-GCM in Neon Postgres</span>
                <span>&middot;</span>
                <span>Zero per-page env vars · Never sent back to browsers</span>
              </div>
              {trimmedToken.length > 0 && (
                <span className="font-mono text-[10.5px] text-fg-muted">
                  {trimmedToken.length} chars
                </span>
              )}
            </div>
          </div>

          {/* Error Feedback */}
          {errorMsg && (
            <div className="glow-border glow-danger flex items-start gap-2.5 rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-xs text-danger">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">
                  Token Verification Failed — Not Saved
                </div>
                <div className="mt-0.5 text-danger">{errorMsg}</div>
              </div>
            </div>
          )}

          {/* Live Verification + Encryption + Initial Sync Scorecard */}
          {result && (
            <div
              className={`glow-border space-y-3 rounded-xl border p-4 text-xs ${
                result.permissions.overallOk
                  ? "glow-success border-success-border bg-success-soft"
                  : "glow-warning border-warning-border bg-warning-soft"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {result.permissions.overallOk ? (
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-warning" />
                  )}
                  <span className="font-semibold text-fg">
                    {result.testOnly
                      ? `Token Verified (Test Only): @${result.verified.username}`
                      : `Verified, Encrypted & Merged: ${result.page?.city_name || `@${result.verified.username}`} (@${result.verified.username})`}
                  </span>
                  <span className="rounded border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] text-fg-muted">
                    ID: {result.verified.user_id}
                  </span>
                  <span className="rounded border border-success-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-success">
                    {result.verified.never_expires
                      ? "Never expires (SUAT)"
                      : result.verified.expires_at
                        ? `Expires ${formatDateShort(result.verified.expires_at)}`
                        : "Active"}
                  </span>
                  {!result.testOnly && (
                    <span className="inline-flex items-center gap-1 rounded border border-primary-border bg-primary-soft px-2 py-0.5 text-[10.5px] font-semibold text-primary-light">
                      <Lock className="h-2.5 w-2.5" />
                      {result.verified.encryption}
                    </span>
                  )}
                </div>

                {!result.testOnly && result.page && (
                  <Link
                    href={`/pages/${result.page.id}`}
                    className="btn-primary-gradient inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
                  >
                    Open Page Report
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                )}
              </div>

              {/* 4-Check Live Verification Grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {result.permissions.checks
                  .filter((c) => c.key !== "account_type")
                  .map((c) => (
                    <div
                      key={c.key}
                      className={`glow-border rounded-lg border bg-surface p-2.5 ${
                        c.ok
                          ? "glow-success border-success-border"
                          : "glow-warning border-warning-border"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold text-fg">
                        {c.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
                        )}
                        <span className="truncate text-[11.5px]">
                          {c.key === "me_profile"
                            ? "Account & Profile"
                            : c.key === "stories_read"
                              ? "Live Stories"
                              : c.key === "media_read"
                                ? "Reels & Links"
                                : "Reel Insights"}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-fg-muted">
                        {c.detail}
                      </p>
                      {!c.ok && c.fixHint && (
                        <p className="mt-1 text-[10.5px] font-medium text-warning">
                          Fix: {c.fixHint}
                        </p>
                      )}
                    </div>
                  ))}
              </div>

              {/* Initial Sync Summary */}
              {!result.testOnly && result.initialSync && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[11.5px] text-fg-muted">
                  <span>
                    <strong className="font-semibold text-fg">
                      Synced &amp; Merged into All Trackers:
                    </strong>{" "}
                    {formatNumber(result.initialSync.storiesSeen)} live stories (
                    {formatNumber(result.initialSync.storiesNew)} new) &middot;{" "}
                    {formatNumber(result.initialSync.mediaFetched)} recent media
                    &middot; {formatNumber(result.initialSync.reelsSnapshotted)}{" "}
                    reel insight snapshot(s)
                    {result.verified.followers_count !== null && (
                      <>
                        {" "}
                        &middot; {formatNumber(result.verified.followers_count)}{" "}
                        followers
                      </>
                    )}
                  </span>
                  {result.initialSync.error && (
                    <span className="font-medium text-warning">
                      Note: {result.initialSync.error}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Clean Action Footer Band */}
        <div className="glow-edge-t flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-2 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-fg-muted">
            <span className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1 text-fg">
              1. Verify live
            </span>
            <span className="text-fg-subtle">&rarr;</span>
            <span className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1 text-fg">
              2. Encrypt (AES-256)
            </span>
            <span className="text-fg-subtle">&rarr;</span>
            <span className="rounded-md border border-border-strong bg-surface-3 px-2.5 py-1 text-fg">
              3. Sync &amp; merge pages
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canTest}
              onClick={() => void submit(true)}
              className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
            >
              <FlaskConical className="h-3.5 w-3.5 text-primary" />
              {busyMode === "test" ? "Testing Token..." : "Test Token Only"}
            </button>
            <button
              type="submit"
              disabled={!canSave}
              className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
            >
              {busyMode === "save" ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {busyMode === "save"
                ? "Verifying, Encrypting & Syncing..."
                : presetPage
                  ? "Verify, Encrypt & Update Token"
                  : "Verify, Encrypt & Save Page"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
