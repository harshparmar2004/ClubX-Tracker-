"use client";

import {
  AlertTriangle,
  AtSign,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FlaskConical,
  Hash,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  User,
  XCircle,
} from "lucide-react";
import {
  useEffect,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import type { PageSafe } from "@/lib/db/types";
import { formatDateShort } from "@/lib/format";
import type { AccountPermissionsReport } from "@/lib/instagram/types";

export interface EditablePage extends PageSafe {
  token_days_left: number | null;
  effective_story_min: number;
  effective_reel_min: number;
}

interface TestResult {
  verified: {
    user_id: string;
    username: string;
    account_type: string;
    token_kind: "unified_suat" | "instagram_login";
    never_expires: boolean;
  };
  permissions: AccountPermissionsReport;
}

interface EditPageDrawerProps {
  page: EditablePage | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onDeleted: (message: string) => Promise<void>;
}

export function EditPageDrawer({
  page,
  onClose,
  onSaved,
  onDeleted,
}: EditPageDrawerProps) {
  const [cityName, setCityName] = useState("");
  const [ownerLabel, setOwnerLabel] = useState("");
  const [username, setUsername] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [showToken, setShowToken] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  useEffect(() => {
    if (!page) return;
    setCityName(page.city_name || "");
    setOwnerLabel(page.owner_label || "");
    setUsername(page.username || "");
    setIgUserId(page.ig_user_id || "");
    setAccessToken("");
    setShowToken(false);
    setConfirmDelete(false);
    setErrorMsg(null);
    setTestResult(null);
  }, [page]);

  const trimmedToken = accessToken.trim();
  const detectedKind =
    trimmedToken.length >= 8
      ? trimmedToken.startsWith("EAA")
        ? "Unified Login (SUAT · Never expires)"
        : trimmedToken.startsWith("IG")
          ? "Instagram Login (60-day)"
          : "Meta Token"
      : null;

  const maskedTokenStyle: CSSProperties | undefined = showToken
    ? undefined
    : ({ WebkitTextSecurity: "disc" } as CSSProperties);

  const handleTestNewToken = async () => {
    if (!trimmedToken) {
      setErrorMsg("Paste a new access token first to test it.");
      return;
    }
    setErrorMsg(null);
    setTestResult(null);
    setTesting(true);
    try {
      const res = await fetch("/api/instagram/manual-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          testOnly: true,
          accessToken: trimmedToken,
          igUserId: igUserId.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Token verification failed.");
      }
      setTestResult({
        verified: data.verified,
        permissions: data.permissions,
      });
      if (data.verified?.username) setUsername(data.verified.username);
      if (data.verified?.user_id) setIgUserId(String(data.verified.user_id));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to verify access token."
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!page) return;
    if (!cityName.trim()) {
      setErrorMsg("Page Name / City is required.");
      return;
    }

    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/pages/${page.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city_name: cityName.trim(),
          owner_label: ownerLabel.trim(),
          username: username.trim().replace(/^@+/, "") || null,
          ig_user_id: igUserId.trim() || null,
          access_token: trimmedToken || undefined,
          auto_sync: Boolean(trimmedToken),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update page.");
      }
      const msg = data.tokenRotated
        ? `Updated ${data.page.city_name} (@${data.page.username}) — new token live-verified, AES-256-GCM encrypted & synced.`
        : `Updated ${data.page.city_name} details cleanly.`;
      await onSaved(msg);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save changes."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!page) return;
    setErrorMsg(null);
    setDeleting(true);
    try {
      const res = await fetch(`/api/pages/${page.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete page.");
      }
      await onDeleted(
        `Removed ${page.city_name}${page.username ? ` (@${page.username})` : ""} and purged its encrypted token.`
      );
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to delete page."
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ModalDrawer
      open={Boolean(page)}
      onClose={onClose}
      title={`Edit ${page?.city_name || "Instagram Page"}`}
      subtitle="Update handler, city name, @handle, IG Account ID, rotate access token, or remove this page."
    >
      {page && (
        <div className="space-y-5">
          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
            {/* Section 1: Page Identity & Instagram Details */}
            <div className="glow-border glow-1 space-y-3.5 rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary-strong text-[10px] font-bold text-on-accent">
                    1
                  </span>
                  Page Identity &amp; Account Info
                </div>
                <span className="text-[10.5px] font-medium text-fg-subtle">
                  Stored in Neon Postgres
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-page-city"
                    className="mb-1 flex items-center justify-between text-xs font-semibold text-fg"
                  >
                    <span>Page Name / City</span>
                    <span className="text-[10px] font-medium text-danger">
                      Required
                    </span>
                  </label>
                  <div className="relative">
                    <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      id="edit-page-city"
                      type="text"
                      required
                      autoComplete="off"
                      value={cityName}
                      onChange={(e) => setCityName(e.target.value)}
                      placeholder="e.g. Cult Mumbai or Atlanta"
                      className="input-dark w-full rounded-lg py-2 pl-8.5 pr-3 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-page-owner"
                    className="mb-1 block text-xs font-semibold text-fg"
                  >
                    Person Handling Page
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      id="edit-page-owner"
                      type="text"
                      autoComplete="off"
                      value={ownerLabel}
                      onChange={(e) => setOwnerLabel(e.target.value)}
                      placeholder="e.g. Zoe Jenkins"
                      className="input-dark w-full rounded-lg py-2 pl-8.5 pr-3 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-page-handle"
                    className="mb-1 block text-xs font-semibold text-fg"
                  >
                    Instagram Page Handle
                  </label>
                  <div className="relative">
                    <AtSign className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      id="edit-page-handle"
                      type="text"
                      autoComplete="off"
                      value={username}
                      onChange={(e) =>
                        setUsername(e.target.value.replace(/^@+/, ""))
                      }
                      placeholder="launch.atlanta"
                      className="input-dark w-full rounded-lg py-2 pl-8.5 pr-3 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-page-igid"
                    className="mb-1 flex items-center justify-between text-xs font-semibold text-fg"
                  >
                    <span>Instagram Account ID</span>
                    <span className="text-[10px] font-normal text-fg-subtle">
                      Numeric ID
                    </span>
                  </label>
                  <div className="relative">
                    <Hash className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                    <input
                      id="edit-page-igid"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={igUserId}
                      onChange={(e) => setIgUserId(e.target.value)}
                      placeholder="17841469864212473"
                      className="input-dark w-full rounded-lg py-2 pl-8.5 pr-3 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: Meta / Instagram Access Token (Optional Rotation) */}
            <div className="glow-border glow-1 space-y-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary-strong text-[10px] font-bold text-on-accent">
                    2
                  </span>
                  Meta / Instagram Access Token
                </div>

                {page.is_connected ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[10.5px] font-semibold text-success">
                    <Lock className="h-3 w-3" />
                    Encrypted ·{" "}
                    {page.token_expires_at
                      ? `${page.token_days_left ?? 0}d left`
                      : "SUAT (Never expires)"}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-[10.5px] font-semibold text-warning">
                    Not Connected
                  </span>
                )}
              </div>

              {page.is_connected && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[11px] text-fg-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-success" />
                    Current token encrypted at rest (AES-256-GCM)
                  </span>
                  <span className="font-mono text-[10.5px] text-fg-subtle">
                    {page.token_fingerprint
                      ? page.token_fingerprint
                      : page.token_expires_at
                        ? `Exp ${formatDateShort(page.token_expires_at)}`
                        : "Verified"}
                  </span>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="edit-page-token"
                    className="text-xs font-semibold text-fg"
                  >
                    Replace / Rotate Access Token
                  </label>
                  {detectedKind ? (
                    <span className="rounded-full border border-primary-border bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary-light">
                      {detectedKind}
                    </span>
                  ) : (
                    <span className="text-[10.5px] text-fg-subtle">
                      Optional — leave blank to keep current
                    </span>
                  )}
                </div>

                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                  <input
                    id="edit-page-token"
                    name="meta_page_rotation_secret"
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    style={maskedTokenStyle}
                    value={accessToken}
                    onChange={(e) => {
                      setAccessToken(e.target.value);
                      setTestResult(null);
                      setErrorMsg(null);
                    }}
                    placeholder="Paste new EAA… (SUAT) or IGAA… token to rotate..."
                    className="input-dark w-full rounded-lg py-2 pl-9 pr-24 font-mono text-xs placeholder:font-sans"
                  />
                  <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
                    {trimmedToken && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccessToken("");
                          setTestResult(null);
                          setErrorMsg(null);
                        }}
                        className="rounded px-1.5 py-1 text-[10.5px] font-medium text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-semibold"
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

                {trimmedToken && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-fg-muted">
                      Will verify live, encrypt (AES-256-GCM) &amp; sync on save.
                    </span>
                    <button
                      type="button"
                      disabled={testing || saving}
                      onClick={handleTestNewToken}
                      className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                    >
                      {testing ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <FlaskConical className="h-3 w-3 text-primary" />
                      )}
                      {testing ? "Testing..." : "Test New Token"}
                    </button>
                  </div>
                )}
              </div>

              {/* Live Test Scorecard */}
              {testResult && (
                <div className="glow-border glow-success space-y-1.5 rounded-lg border border-success-border bg-success-soft p-3 text-xs text-success">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    Token Live-Verified: @{testResult.verified.username} (ID{" "}
                    {testResult.verified.user_id})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {testResult.permissions.checks.map((c) => (
                      <span
                        key={c.key}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                          c.ok
                            ? "border-success-border bg-surface-2 text-success"
                            : "border-warning-border bg-warning-soft text-warning"
                        }`}
                      >
                        {c.ok ? "✓" : "!"} {c.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Error Alert */}
            {errorMsg && (
              <div className="glow-border glow-danger flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Primary Action Footer */}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving || deleting}
                onClick={onClose}
                className="btn-secondary-dark rounded-lg px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting || !cityName.trim()}
                className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : trimmedToken ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {saving
                  ? trimmedToken
                    ? "Verifying & Saving..."
                    : "Saving..."
                  : trimmedToken
                    ? "Verify, Encrypt & Save"
                    : "Save Changes"}
              </button>
            </div>
          </form>

          {/* Section 3: Danger Zone — Permanent Delete */}
          <div className="glow-border glow-danger space-y-2.5 rounded-xl border border-danger-border bg-danger-soft p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <h4 className="text-xs font-semibold text-danger">
                    Delete Instagram Page
                  </h4>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-fg-muted">
                    Permanently removes <strong className="text-fg">{page.city_name}</strong>
                    {page.username ? ` (@${page.username})` : ""}, purges its
                    encrypted access token from Postgres, and deletes its
                    tracking history.
                  </p>
                </div>
              </div>
            </div>

            {!confirmDelete ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-surface-2 px-3 py-1.5 text-xs font-semibold text-danger transition-all duration-150 hover:bg-danger hover:text-on-accent disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Page
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-surface px-3 py-2.5">
                <span className="text-[11.5px] font-semibold text-danger">
                  Confirm permanent deletion of {page.city_name}?
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="btn-secondary-dark rounded-md px-2.5 py-1 text-[11px] font-semibold"
                  >
                    Keep Page
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleConfirmDelete}
                    className="inline-flex items-center gap-1 rounded-md bg-danger px-3 py-1 text-[11px] font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
                  >
                    {deleting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    {deleting ? "Deleting..." : "Yes, Delete Permanently"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </ModalDrawer>
  );
}
