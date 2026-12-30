import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  cachedQuery,
  clearAllServerCache,
  invalidateCachePrefixes,
} from "@/lib/cache/memory-cache";
import {
  computeTokenFingerprint,
  decryptSecret,
  encryptSecret,
  maskSecret,
  redactSecrets,
} from "@/lib/crypto";
import { generateDemoDataset, type DemoDataset } from "@/lib/demo/generator";
import { isUnifiedLoginToken } from "@/lib/instagram/config";
import {
  hasDatabaseUrl,
  isDemoModeEnabled,
  withRlsClient,
  type RlsRole,
} from "./pool";
import type {
  AccountType,
  AlertItem,
  AlertRules,
  AlertType,
  AppConfig,
  AppConfigPublic,
  AuditLog,
  DailyRecord,
  FollowerSnapshot,
  MediaItem,
  MediaSnapshot,
  MonthlySnapshot,
  PageInternal,
  PageSafe,
  PageStatus,
  Profile,
  ProfileInternal,
  Story,
  SyncLog,
  TokenAction,
  TokenKind,
  TokenLog,
  UserRole,
} from "./types";

export interface AccessContext {
  role: RlsRole;
  userId: string | null;
}

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

/**
 * When DATABASE_URL is configured (e.g. Neon Postgres on Render), all reads/writes
 * execute against Postgres with RLS. When DATABASE_URL is unset locally:
 * - USE_DEMO_DATA=true  -> `.demo-store.json` (15 synthetic demo cities)
 * - USE_DEMO_DATA=false -> `.pagetracker-live.json` (100% clean real-API vault, zero fake data)
 */
function useLocalDemoStore(): boolean {
  return !hasDatabaseUrl();
}

const DEMO_STORE_PATH = path.join(process.cwd(), ".demo-store.json");
const LIVE_STORE_PATH = path.join(process.cwd(), ".pagetracker-live.json");

declare global {
  var __pagetrackerDemoStore: DemoDataset | undefined;
  var __pagetrackerStoreMode: "demo" | "live" | undefined;
}

function getActiveStoreMode(): "demo" | "live" {
  return isDemoModeEnabled() ? "demo" : "live";
}

function getActiveStorePath(): string {
  return getActiveStoreMode() === "demo" ? DEMO_STORE_PATH : LIVE_STORE_PATH;
}

function createCleanLiveStore(): DemoDataset {
  const now = new Date().toISOString();
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
  ).replace(/\/$/, "");
  const bootstrapEmail = (
    process.env.ADMIN_BOOTSTRAP_EMAIL || "admin@pagetracker.local"
  )
    .trim()
    .toLowerCase();

  return {
    storeVersion: 7,
    profiles: [
      {
        id: "local-super-admin-1",
        email: bootstrapEmail,
        name: "Super Admin",
        role: "admin",
        status: "active",
        invited_by: null,
        created_at: now,
        updated_at: now,
      },
    ],
    appConfig: {
      id: 1,
      meta_app_id: null,
      encrypted_meta_app_secret: null,
      redirect_uri: `${appUrl}/api/instagram/oauth/callback`,
      timezone: "Asia/Kolkata",
      daily_cutoff_hour: 22,
      manager_review_time: "22:30",
      day_grace_hours: 0,
      month_start_day: 1,
      default_story_min: 15,
      default_reel_min: 2,
      default_post_min: 0,
      sync_frequency_minutes: 60,
      alert_rules: {
        missed_day: true,
        token_expiring: true,
        token_failed: true,
        sync_failed: true,
      },
      updated_at: now,
    },
    pages: [],
    stories: [],
    media: [],
    mediaSnapshots: [],
    followerSnapshots: [],
    dailyRecords: [],
    monthlySnapshots: [],
    syncLogs: [],
    tokenLogs: [],
    alerts: [],
    auditLogs: [],
  };
}

function isFreshDemoStore(
  store: DemoDataset | undefined,
  mode: "demo" | "live"
): store is DemoDataset {
  if (!store || !Array.isArray(store.pages)) return false;
  if (mode === "demo" && store.pages.length === 0) return false;
  if (!Array.isArray(store.followerSnapshots)) return false;
  if (!Array.isArray(store.monthlySnapshots)) return false;
  if (!Array.isArray(store.auditLogs)) return false;
  return store.storeVersion === 7;
}

function loadDemoStore(): DemoDataset {
  const mode = getActiveStoreMode();
  const storePath = getActiveStorePath();

  if (
    globalThis.__pagetrackerStoreMode === mode &&
    isFreshDemoStore(globalThis.__pagetrackerDemoStore, mode)
  ) {
    return globalThis.__pagetrackerDemoStore;
  }
  try {
    if (fs.existsSync(storePath)) {
      const raw = fs.readFileSync(storePath, "utf8");
      const parsed = JSON.parse(raw) as DemoDataset;
      if (isFreshDemoStore(parsed, mode)) {
        globalThis.__pagetrackerDemoStore = parsed;
        globalThis.__pagetrackerStoreMode = mode;
        return parsed;
      }
    }
  } catch {
    // Regenerate cleanly if file was corrupted or key changed
  }
  const fresh =
    mode === "demo" ? generateDemoDataset(new Date()) : createCleanLiveStore();
  globalThis.__pagetrackerDemoStore = fresh;
  globalThis.__pagetrackerStoreMode = mode;
  saveDemoStore(fresh);
  return fresh;
}

function saveDemoStore(store: DemoDataset): void {
  const mode = getActiveStoreMode();
  const storePath = getActiveStorePath();
  globalThis.__pagetrackerDemoStore = store;
  globalThis.__pagetrackerStoreMode = mode;
  try {
    fs.writeFileSync(storePath, JSON.stringify(store), "utf8");
  } catch {
    // Read-only filesystem (e.g. serverless) — keep in memory
  }
}

export function resetLocalDemoStore(): DemoDataset {
  const fresh =
    getActiveStoreMode() === "demo"
      ? generateDemoDataset(new Date())
      : createCleanLiveStore();
  saveDemoStore(fresh);
  return fresh;
}

function toPageSafe(p: PageInternal): PageSafe {
  return {
    id: p.id,
    city_name: p.city_name,
    owner_label: p.owner_label,
    ig_user_id: p.ig_user_id,
    username: p.username,
    account_type: p.account_type,
    is_connected: Boolean(p.encrypted_token),
    token_kind: p.token_kind ?? null,
    token_fingerprint: p.token_fingerprint ?? null,
    token_issued_at: p.token_issued_at,
    token_expires_at: p.token_expires_at,
    status: p.status,
    last_sync_at: p.last_sync_at,
    last_error: p.last_error,
    story_min: p.story_min,
    reel_min: p.reel_min,
    post_min: p.post_min ?? null,
    monthly_views_target: p.monthly_views_target,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

function toAppConfigPublic(c: AppConfig): AppConfigPublic {
  let masked = "";
  if (c.encrypted_meta_app_secret) {
    try {
      masked = maskSecret(decryptSecret(c.encrypted_meta_app_secret));
    } catch {
      masked = "••••••••••••••••";
    }
  }
  return {
    id: c.id,
    meta_app_id: c.meta_app_id,
    has_meta_app_secret: Boolean(c.encrypted_meta_app_secret),
    masked_meta_app_secret: masked,
    redirect_uri: c.redirect_uri,
    timezone: c.timezone,
    daily_cutoff_hour: Number(c.daily_cutoff_hour ?? 22),
    manager_review_time: c.manager_review_time || "22:30",
    day_grace_hours: c.day_grace_hours,
    month_start_day: c.month_start_day,
    default_story_min: c.default_story_min,
    default_reel_min: c.default_reel_min,
    default_post_min: Number(c.default_post_min ?? 0),
    sync_frequency_minutes: c.sync_frequency_minutes,
    alert_rules: c.alert_rules,
    updated_at: c.updated_at,
  };
}

function assertWriteRole(ctx: AccessContext) {
  if (ctx.role !== "admin" && ctx.role !== "system") {
    throw new Error("Forbidden: admin privileges required.");
  }
}

function normalizePgDate(val: unknown): string {
  if (val instanceof Date) {
    const year = val.getFullYear();
    const month = String(val.getMonth() + 1).padStart(2, "0");
    const day = String(val.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(val).slice(0, 10);
}

function normalizeIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function normalizeNullableIso(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return normalizeIso(val);
}

function normalizeNullableNum(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isNaN(n) ? null : n;
}

const CACHE_TTL = {
  config: 300_000,
  profiles: 300_000,
  pages: 300_000,
  tracking: 300_000,
  monthly: 300_000,
  logs: 120_000,
} as const;

function makeFilterKey(
  prefix: string,
  filter?: Record<string, unknown>
): string {
  if (!filter) return `${prefix}:all`;
  const parts: string[] = [];
  for (const key of Object.keys(filter).sort()) {
    const val = filter[key];
    if (val === undefined || val === null) continue;
    if (Array.isArray(val)) {
      if (val.length === 0) continue;
      const sorted = [...val].sort().join(",");
      parts.push(
        sorted.length > 160
          ? `${key}=h:${crypto.createHash("sha1").update(sorted).digest("hex")}`
          : `${key}=[${sorted}]`
      );
    } else {
      parts.push(`${key}=${String(val)}`);
    }
  }
  return parts.length ? `${prefix}:${parts.join("&")}` : `${prefix}:all`;
}

// =============================================================================
// APP CONFIG
// =============================================================================

export async function getAppConfigPublic(
  ctx: AccessContext
): Promise<AppConfigPublic> {
  if (useLocalDemoStore()) {
    return toAppConfigPublic(loadDemoStore().appConfig);
  }
  const cacheKey = `config:public:${ctx.role === "viewer" ? "viewer" : "admin"}`;
  return cachedQuery(cacheKey, CACHE_TTL.config, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      if (ctx.role === "admin" || ctx.role === "system") {
        const res = await client.query("SELECT * FROM app_config WHERE id = 1");
        const row = res.rows[0];
        if (!row) throw new Error("app_config row missing");
        return toAppConfigPublic({
          ...row,
          updated_at: normalizeIso(row.updated_at),
        });
      }
      const res = await client.query("SELECT * FROM get_app_config_safe()");
      const row = res.rows[0];
      if (!row) throw new Error("app_config row missing");
      return {
        id: row.id,
        meta_app_id: row.meta_app_id,
        has_meta_app_secret: Boolean(row.has_meta_app_secret),
        masked_meta_app_secret: row.has_meta_app_secret
          ? "••••••••••••••••"
          : "",
        redirect_uri: row.redirect_uri,
        timezone: row.timezone,
        daily_cutoff_hour: Number(row.daily_cutoff_hour ?? 22),
        manager_review_time: row.manager_review_time || "22:30",
        day_grace_hours: Number(row.day_grace_hours),
        month_start_day: Number(row.month_start_day),
        default_story_min: Number(row.default_story_min),
        default_reel_min: Number(row.default_reel_min),
        default_post_min: Number(row.default_post_min ?? 0),
        sync_frequency_minutes: Number(row.sync_frequency_minutes),
        alert_rules: row.alert_rules,
        updated_at: normalizeIso(row.updated_at),
      };
    })
  );
}

/** Server-only helper returning decrypted Meta App Secret (admin/system only). */
export async function getMetaCredentialsInternal(
  ctx: AccessContext
): Promise<{
  metaAppId: string | null;
  metaAppSecret: string | null;
  redirectUri: string;
}> {
  assertWriteRole(ctx);
  if (useLocalDemoStore()) {
    const c = loadDemoStore().appConfig;
    return {
      metaAppId: c.meta_app_id,
      metaAppSecret: c.encrypted_meta_app_secret
        ? decryptSecret(c.encrypted_meta_app_secret)
        : null,
      redirectUri: c.redirect_uri,
    };
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      "SELECT meta_app_id, encrypted_meta_app_secret, redirect_uri FROM app_config WHERE id = 1"
    );
    const row = res.rows[0];
    if (!row) {
      return { metaAppId: null, metaAppSecret: null, redirectUri: "" };
    }
    return {
      metaAppId: row.meta_app_id,
      metaAppSecret: row.encrypted_meta_app_secret
        ? decryptSecret(row.encrypted_meta_app_secret)
        : null,
      redirectUri: row.redirect_uri,
    };
  });
}

export async function updateAppConfig(
  ctx: AccessContext,
  patch: Partial<{
    meta_app_id: string | null;
    meta_app_secret_plaintext: string | null;
    redirect_uri: string;
    timezone: string;
    daily_cutoff_hour: number;
    manager_review_time: string;
    day_grace_hours: number;
    month_start_day: number;
    default_story_min: number;
    default_reel_min: number;
    default_post_min: number;
    sync_frequency_minutes: number;
    alert_rules: AlertRules;
  }>
): Promise<AppConfigPublic> {
  assertWriteRole(ctx);
  const encryptedSecret =
    patch.meta_app_secret_plaintext !== undefined
      ? patch.meta_app_secret_plaintext
        ? encryptSecret(patch.meta_app_secret_plaintext)
        : null
      : undefined;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const c = store.appConfig;
    if (patch.meta_app_id !== undefined) c.meta_app_id = patch.meta_app_id;
    if (encryptedSecret !== undefined)
      c.encrypted_meta_app_secret = encryptedSecret;
    if (patch.redirect_uri !== undefined) c.redirect_uri = patch.redirect_uri;
    if (patch.timezone !== undefined) c.timezone = patch.timezone;
    if (patch.daily_cutoff_hour !== undefined)
      c.daily_cutoff_hour = patch.daily_cutoff_hour;
    if (patch.manager_review_time !== undefined)
      c.manager_review_time = patch.manager_review_time;
    if (patch.day_grace_hours !== undefined)
      c.day_grace_hours = patch.day_grace_hours;
    if (patch.month_start_day !== undefined)
      c.month_start_day = patch.month_start_day;
    if (patch.default_story_min !== undefined)
      c.default_story_min = patch.default_story_min;
    if (patch.default_reel_min !== undefined)
      c.default_reel_min = patch.default_reel_min;
    if (patch.default_post_min !== undefined)
      c.default_post_min = patch.default_post_min;
    if (patch.sync_frequency_minutes !== undefined)
      c.sync_frequency_minutes = patch.sync_frequency_minutes;
    if (patch.alert_rules !== undefined) c.alert_rules = patch.alert_rules;
    c.updated_at = new Date().toISOString();
    saveDemoStore(store);
    return toAppConfigPublic(c);
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const sets: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    const add = (col: string, val: unknown) => {
      sets.push(`${col} = $${i++}`);
      values.push(val);
    };

    if (patch.meta_app_id !== undefined) add("meta_app_id", patch.meta_app_id);
    if (encryptedSecret !== undefined)
      add("encrypted_meta_app_secret", encryptedSecret);
    if (patch.redirect_uri !== undefined)
      add("redirect_uri", patch.redirect_uri);
    if (patch.timezone !== undefined) add("timezone", patch.timezone);
    if (patch.daily_cutoff_hour !== undefined)
      add("daily_cutoff_hour", patch.daily_cutoff_hour);
    if (patch.manager_review_time !== undefined)
      add("manager_review_time", patch.manager_review_time);
    if (patch.day_grace_hours !== undefined)
      add("day_grace_hours", patch.day_grace_hours);
    if (patch.month_start_day !== undefined)
      add("month_start_day", patch.month_start_day);
    if (patch.default_story_min !== undefined)
      add("default_story_min", patch.default_story_min);
    if (patch.default_reel_min !== undefined)
      add("default_reel_min", patch.default_reel_min);
    if (patch.default_post_min !== undefined)
      add("default_post_min", patch.default_post_min);
    if (patch.sync_frequency_minutes !== undefined)
      add("sync_frequency_minutes", patch.sync_frequency_minutes);
    if (patch.alert_rules !== undefined)
      add("alert_rules", JSON.stringify(patch.alert_rules));

    if (sets.length > 0) {
      sets.push("updated_at = NOW()");
      await client.query(
        `UPDATE app_config SET ${sets.join(", ")} WHERE id = 1`,
        values
      );
    }
    const res = await client.query("SELECT * FROM app_config WHERE id = 1");
    const row = res.rows[0];
    invalidateCachePrefixes("config:");
    return toAppConfigPublic({
      ...row,
      updated_at: normalizeIso(row.updated_at),
    });
  });
}

// =============================================================================
// PAGES (Client-safe vs server-only encrypted token operations)
// =============================================================================

export async function listPagesSafe(ctx: AccessContext): Promise<PageSafe[]> {
  if (useLocalDemoStore()) {
    return loadDemoStore()
      .pages.map(toPageSafe)
      .sort((a, b) => a.city_name.localeCompare(b.city_name));
  }
  return cachedQuery("pages:safe", CACHE_TTL.pages, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const res = await client.query("SELECT * FROM get_pages_safe()");
      return res.rows.map((r) => ({
        id: r.id,
        city_name: r.city_name,
        owner_label: r.owner_label ?? "",
        ig_user_id: r.ig_user_id,
        username: r.username,
        account_type: r.account_type,
        is_connected: Boolean(r.is_connected),
        token_kind: (r.token_kind as TokenKind | null) ?? null,
        token_fingerprint: r.token_fingerprint
          ? String(r.token_fingerprint)
          : null,
        token_issued_at: normalizeNullableIso(r.token_issued_at),
        token_expires_at: normalizeNullableIso(r.token_expires_at),
        status: r.status,
        last_sync_at: normalizeNullableIso(r.last_sync_at),
        last_error: r.last_error,
        story_min: normalizeNullableNum(r.story_min),
        reel_min: normalizeNullableNum(r.reel_min),
        post_min: normalizeNullableNum(r.post_min),
        monthly_views_target: normalizeNullableNum(r.monthly_views_target),
        created_at: normalizeIso(r.created_at),
        updated_at: normalizeIso(r.updated_at),
      }));
    })
  );
}

export async function getPageSafeById(
  ctx: AccessContext,
  pageId: string
): Promise<PageSafe | null> {
  const all = await listPagesSafe(ctx);
  return all.find((p) => p.id === pageId) ?? null;
}

/** Server-only: retrieves decrypted token + metadata for jobs / admin test actions. */
export async function getPageWithDecryptedToken(
  ctx: AccessContext,
  pageId: string
): Promise<{ page: PageSafe; accessToken: string | null } | null> {
  assertWriteRole(ctx);
  if (useLocalDemoStore()) {
    const p = loadDemoStore().pages.find((x) => x.id === pageId);
    if (!p) return null;
    return {
      page: toPageSafe(p),
      accessToken: p.encrypted_token ? decryptSecret(p.encrypted_token) : null,
    };
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query("SELECT * FROM pages WHERE id = $1", [
      pageId,
    ]);
    const r = res.rows[0];
    if (!r) return null;
    const internal: PageInternal = {
      id: r.id,
      city_name: r.city_name,
      owner_label: r.owner_label ?? "",
      ig_user_id: r.ig_user_id,
      username: r.username,
      account_type: r.account_type,
      encrypted_token: r.encrypted_token,
      token_issued_at: normalizeNullableIso(r.token_issued_at),
      token_expires_at: normalizeNullableIso(r.token_expires_at),
      status: r.status,
      last_sync_at: normalizeNullableIso(r.last_sync_at),
      last_error: r.last_error,
      story_min: normalizeNullableNum(r.story_min),
      reel_min: normalizeNullableNum(r.reel_min),
      post_min: normalizeNullableNum(r.post_min),
      monthly_views_target: normalizeNullableNum(r.monthly_views_target),
      created_at: normalizeIso(r.created_at),
      updated_at: normalizeIso(r.updated_at),
    };
    return {
      page: toPageSafe(internal),
      accessToken: internal.encrypted_token
        ? decryptSecret(internal.encrypted_token)
        : null,
    };
  });
}

export async function createOrUpsertPage(
  ctx: AccessContext,
  input: {
    id?: string;
    city_name: string;
    owner_label?: string;
    ig_user_id?: string | null;
    username?: string | null;
    account_type?: AccountType | null;
    access_token_plaintext?: string | null;
    token_kind?: TokenKind | null;
    token_issued_at?: string | null;
    token_expires_at?: string | null;
    status?: PageStatus;
    story_min?: number | null;
    reel_min?: number | null;
    post_min?: number | null;
    monthly_views_target?: number | null;
  }
): Promise<PageSafe> {
  assertWriteRole(ctx);
  const now = new Date().toISOString();
  const trimmedCity = input.city_name.trim();
  const normalizedIgUserId = input.ig_user_id?.trim() || null;

  const encryptedToken =
    input.access_token_plaintext !== undefined
      ? input.access_token_plaintext
        ? encryptSecret(input.access_token_plaintext)
        : null
      : undefined;

  const tokenKind: TokenKind | null | undefined =
    input.token_kind !== undefined
      ? input.token_kind
      : input.access_token_plaintext
        ? isUnifiedLoginToken(input.access_token_plaintext)
          ? "unified_suat"
          : "instagram_login"
        : input.access_token_plaintext === null
          ? null
          : undefined;

  const tokenFingerprint: string | null | undefined =
    input.access_token_plaintext !== undefined
      ? input.access_token_plaintext
        ? computeTokenFingerprint(input.access_token_plaintext)
        : null
      : undefined;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const existing =
      (input.id ? store.pages.find((p) => p.id === input.id) : undefined) ??
      (normalizedIgUserId
        ? store.pages.find((p) => p.ig_user_id === normalizedIgUserId)
        : undefined) ??
      store.pages.find(
        (p) => p.city_name.toLowerCase() === trimmedCity.toLowerCase()
      );

    if (existing) {
      existing.city_name = trimmedCity;
      if (input.owner_label !== undefined)
        existing.owner_label = input.owner_label;
      if (input.ig_user_id !== undefined)
        existing.ig_user_id = normalizedIgUserId;
      if (input.username !== undefined) existing.username = input.username;
      if (input.account_type !== undefined)
        existing.account_type = input.account_type;
      if (encryptedToken !== undefined)
        existing.encrypted_token = encryptedToken;
      if (tokenKind !== undefined) existing.token_kind = tokenKind;
      if (tokenFingerprint !== undefined)
        existing.token_fingerprint = tokenFingerprint;
      if (input.token_issued_at !== undefined)
        existing.token_issued_at = input.token_issued_at;
      if (input.token_expires_at !== undefined)
        existing.token_expires_at = input.token_expires_at;
      if (input.status !== undefined) existing.status = input.status;
      if (input.story_min !== undefined) existing.story_min = input.story_min;
      if (input.reel_min !== undefined) existing.reel_min = input.reel_min;
      if (input.post_min !== undefined) existing.post_min = input.post_min;
      if (input.monthly_views_target !== undefined)
        existing.monthly_views_target = input.monthly_views_target;
      existing.last_error =
        input.status === "active" ? null : existing.last_error;
      existing.updated_at = now;
      saveDemoStore(store);
      return toPageSafe(existing);
    }

    const created: PageInternal = {
      id: input.id ?? crypto.randomUUID(),
      city_name: trimmedCity,
      owner_label: input.owner_label ?? "",
      ig_user_id: normalizedIgUserId,
      username: input.username ?? null,
      account_type: input.account_type ?? null,
      encrypted_token: encryptedToken ?? null,
      token_kind: tokenKind ?? null,
      token_fingerprint: tokenFingerprint ?? null,
      token_issued_at: input.token_issued_at ?? null,
      token_expires_at: input.token_expires_at ?? null,
      status: input.status ?? (encryptedToken ? "active" : "paused"),
      last_sync_at: null,
      last_error: null,
      story_min: input.story_min ?? null,
      reel_min: input.reel_min ?? null,
      post_min: input.post_min ?? null,
      monthly_views_target: input.monthly_views_target ?? null,
      created_at: now,
      updated_at: now,
    };
    store.pages.push(created);
    saveDemoStore(store);
    return toPageSafe(created);
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    // Resolve existing row cleanly by id -> ig_user_id -> case-insensitive city_name
    // so reconnecting or renaming a page never trips a UNIQUE constraint collision on Neon Postgres.
    let targetId: string | null = input.id ?? null;

    if (!targetId && normalizedIgUserId) {
      const byIg = await client.query(
        "SELECT id FROM pages WHERE ig_user_id = $1 LIMIT 1",
        [normalizedIgUserId]
      );
      if (byIg.rows[0]) targetId = String(byIg.rows[0].id);
    }
    if (!targetId) {
      const byCity = await client.query(
        "SELECT id FROM pages WHERE LOWER(city_name) = LOWER($1) LIMIT 1",
        [trimmedCity]
      );
      if (byCity.rows[0]) targetId = String(byCity.rows[0].id);
    }

    if (targetId) {
      const sets: string[] = ["city_name = $2", "updated_at = NOW()"];
      const vals: unknown[] = [targetId, trimmedCity];
      let idx = 3;
      const add = (col: string, val: unknown) => {
        sets.push(`${col} = $${idx++}`);
        vals.push(val);
      };
      if (input.owner_label !== undefined)
        add("owner_label", input.owner_label);
      if (input.ig_user_id !== undefined) add("ig_user_id", normalizedIgUserId);
      if (input.username !== undefined) add("username", input.username);
      if (input.account_type !== undefined)
        add("account_type", input.account_type);
      if (encryptedToken !== undefined) add("encrypted_token", encryptedToken);
      if (tokenKind !== undefined) add("token_kind", tokenKind);
      if (tokenFingerprint !== undefined)
        add("token_fingerprint", tokenFingerprint);
      if (input.token_issued_at !== undefined)
        add("token_issued_at", input.token_issued_at);
      if (input.token_expires_at !== undefined)
        add("token_expires_at", input.token_expires_at);
      if (input.status !== undefined) {
        add("status", input.status);
        if (input.status === "active") add("last_error", null);
      }
      if (input.story_min !== undefined) add("story_min", input.story_min);
      if (input.reel_min !== undefined) add("reel_min", input.reel_min);
      if (input.post_min !== undefined) add("post_min", input.post_min);
      if (input.monthly_views_target !== undefined)
        add("monthly_views_target", input.monthly_views_target);

      const res = await client.query(
        `UPDATE pages SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
        vals
      );
      if (!res.rows[0]) throw new Error("Page not found");
      invalidateCachePrefixes("pages:");
      return mapPgPageToSafe(res.rows[0]);
    }

    const res = await client.query(
      `INSERT INTO pages (
        city_name, owner_label, ig_user_id, username, account_type,
        encrypted_token, token_kind, token_fingerprint,
        token_issued_at, token_expires_at, status,
        story_min, reel_min, post_min, monthly_views_target
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      RETURNING *`,
      [
        trimmedCity,
        input.owner_label ?? "",
        normalizedIgUserId,
        input.username ?? null,
        input.account_type ?? null,
        encryptedToken ?? null,
        tokenKind ?? null,
        tokenFingerprint ?? null,
        input.token_issued_at ?? null,
        input.token_expires_at ?? null,
        input.status ?? (encryptedToken ? "active" : "paused"),
        input.story_min ?? null,
        input.reel_min ?? null,
        input.post_min ?? null,
        input.monthly_views_target ?? null,
      ]
    );
    invalidateCachePrefixes("pages:");
    return mapPgPageToSafe(res.rows[0]);
  });
}

function mapPgPageToSafe(r: Record<string, unknown>): PageSafe {
  return {
    id: String(r.id),
    city_name: String(r.city_name),
    owner_label: String(r.owner_label ?? ""),
    ig_user_id: r.ig_user_id ? String(r.ig_user_id) : null,
    username: r.username ? String(r.username) : null,
    account_type: (r.account_type as AccountType | null) ?? null,
    is_connected: Boolean(r.encrypted_token),
    token_kind: (r.token_kind as TokenKind | null) ?? null,
    token_fingerprint: r.token_fingerprint ? String(r.token_fingerprint) : null,
    token_issued_at: normalizeNullableIso(r.token_issued_at),
    token_expires_at: normalizeNullableIso(r.token_expires_at),
    status: r.status as PageStatus,
    last_sync_at: normalizeNullableIso(r.last_sync_at),
    last_error: r.last_error ? String(r.last_error) : null,
    story_min: normalizeNullableNum(r.story_min),
    reel_min: normalizeNullableNum(r.reel_min),
    post_min: normalizeNullableNum(r.post_min),
    monthly_views_target: normalizeNullableNum(r.monthly_views_target),
    created_at: normalizeIso(r.created_at),
    updated_at: normalizeIso(r.updated_at),
  };
}

export async function updatePageFields(
  ctx: AccessContext,
  pageId: string,
  patch: Partial<{
    city_name: string;
    owner_label: string;
    status: PageStatus;
    last_sync_at: string | null;
    last_error: string | null;
    story_min: number | null;
    reel_min: number | null;
    post_min: number | null;
    monthly_views_target: number | null;
    ig_user_id: string | null;
    username: string | null;
    account_type: AccountType | null;
    access_token_plaintext: string | null;
    token_issued_at: string | null;
    token_expires_at: string | null;
  }>
): Promise<PageSafe> {
  assertWriteRole(ctx);
  const encryptedToken =
    patch.access_token_plaintext !== undefined
      ? patch.access_token_plaintext
        ? encryptSecret(patch.access_token_plaintext)
        : null
      : undefined;
  const tokenKind: TokenKind | null | undefined =
    patch.access_token_plaintext !== undefined
      ? patch.access_token_plaintext
        ? isUnifiedLoginToken(patch.access_token_plaintext)
          ? "unified_suat"
          : "instagram_login"
        : null
      : undefined;
  const tokenFingerprint: string | null | undefined =
    patch.access_token_plaintext !== undefined
      ? patch.access_token_plaintext
        ? computeTokenFingerprint(patch.access_token_plaintext)
        : null
      : undefined;
  const safeLastError =
    patch.last_error !== undefined
      ? patch.last_error
        ? redactSecrets(patch.last_error)
        : null
      : undefined;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const p = store.pages.find((x) => x.id === pageId);
    if (!p) throw new Error("Page not found");
    if (patch.city_name !== undefined) p.city_name = patch.city_name.trim();
    if (patch.owner_label !== undefined) p.owner_label = patch.owner_label;
    if (patch.status !== undefined) p.status = patch.status;
    if (patch.last_sync_at !== undefined) p.last_sync_at = patch.last_sync_at;
    if (safeLastError !== undefined) p.last_error = safeLastError;
    if (patch.story_min !== undefined) p.story_min = patch.story_min;
    if (patch.reel_min !== undefined) p.reel_min = patch.reel_min;
    if (patch.post_min !== undefined) p.post_min = patch.post_min;
    if (patch.monthly_views_target !== undefined)
      p.monthly_views_target = patch.monthly_views_target;
    if (patch.ig_user_id !== undefined) p.ig_user_id = patch.ig_user_id;
    if (patch.username !== undefined) p.username = patch.username;
    if (patch.account_type !== undefined) p.account_type = patch.account_type;
    if (encryptedToken !== undefined) p.encrypted_token = encryptedToken;
    if (tokenKind !== undefined) p.token_kind = tokenKind;
    if (tokenFingerprint !== undefined) p.token_fingerprint = tokenFingerprint;
    if (patch.token_issued_at !== undefined)
      p.token_issued_at = patch.token_issued_at;
    if (patch.token_expires_at !== undefined)
      p.token_expires_at = patch.token_expires_at;
    p.updated_at = new Date().toISOString();
    saveDemoStore(store);
    return toPageSafe(p);
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const sets: string[] = [];
    const vals: unknown[] = [pageId];
    let idx = 2;
    const add = (col: string, val: unknown) => {
      sets.push(`${col} = $${idx++}`);
      vals.push(val);
    };
    if (patch.city_name !== undefined) add("city_name", patch.city_name.trim());
    if (patch.owner_label !== undefined) add("owner_label", patch.owner_label);
    if (patch.status !== undefined) add("status", patch.status);
    if (patch.last_sync_at !== undefined)
      add("last_sync_at", patch.last_sync_at);
    if (safeLastError !== undefined) add("last_error", safeLastError);
    if (patch.story_min !== undefined) add("story_min", patch.story_min);
    if (patch.reel_min !== undefined) add("reel_min", patch.reel_min);
    if (patch.post_min !== undefined) add("post_min", patch.post_min);
    if (patch.monthly_views_target !== undefined)
      add("monthly_views_target", patch.monthly_views_target);
    if (patch.ig_user_id !== undefined) add("ig_user_id", patch.ig_user_id);
    if (patch.username !== undefined) add("username", patch.username);
    if (patch.account_type !== undefined)
      add("account_type", patch.account_type);
    if (encryptedToken !== undefined) add("encrypted_token", encryptedToken);
    if (tokenKind !== undefined) add("token_kind", tokenKind);
    if (tokenFingerprint !== undefined)
      add("token_fingerprint", tokenFingerprint);
    if (patch.token_issued_at !== undefined)
      add("token_issued_at", patch.token_issued_at);
    if (patch.token_expires_at !== undefined)
      add("token_expires_at", patch.token_expires_at);

    sets.push("updated_at = NOW()");
    const res = await client.query(
      `UPDATE pages SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      vals
    );
    if (!res.rows[0]) throw new Error("Page not found");
    invalidateCachePrefixes("pages:");
    return mapPgPageToSafe(res.rows[0]);
  });
}

export async function deletePage(
  ctx: AccessContext,
  pageId: string
): Promise<void> {
  assertWriteRole(ctx);
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    store.pages = store.pages.filter((p) => p.id !== pageId);
    store.stories = store.stories.filter((s) => s.page_id !== pageId);
    const removedMediaIds = new Set(
      store.media.filter((m) => m.page_id === pageId).map((m) => m.id)
    );
    store.media = store.media.filter((m) => m.page_id !== pageId);
    store.mediaSnapshots = store.mediaSnapshots.filter(
      (ms) => !removedMediaIds.has(ms.media_id)
    );
    store.dailyRecords = store.dailyRecords.filter((d) => d.page_id !== pageId);
    store.monthlySnapshots = store.monthlySnapshots.filter(
      (ms) => ms.page_id !== pageId
    );
    store.followerSnapshots = store.followerSnapshots.filter(
      (f) => f.page_id !== pageId
    );
    store.syncLogs = store.syncLogs.filter((l) => l.page_id !== pageId);
    store.tokenLogs = store.tokenLogs.filter((l) => l.page_id !== pageId);
    store.alerts = store.alerts.filter((a) => a.page_id !== pageId);
    saveDemoStore(store);
    return;
  }
  await withRlsClient(ctx.role, ctx.userId, async (client) => {
    await client.query("DELETE FROM pages WHERE id = $1", [pageId]);
  });
  clearAllServerCache();
}

// =============================================================================
// STORIES, MEDIA, MEDIA_SNAPSHOTS
// =============================================================================

export async function upsertStories(
  ctx: AccessContext,
  items: Array<{
    id: string;
    page_id: string;
    posted_at: string;
    permalink: string | null;
  }>
): Promise<number> {
  assertWriteRole(ctx);
  if (items.length === 0) return 0;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const existing = new Set(store.stories.map((s) => s.id));
    let inserted = 0;
    const now = new Date().toISOString();
    for (const item of items) {
      if (!existing.has(item.id)) {
        store.stories.push({
          id: item.id,
          page_id: item.page_id,
          posted_at: item.posted_at,
          permalink: item.permalink,
          first_seen_at: now,
        });
        existing.add(item.id);
        inserted++;
      }
    }
    if (inserted > 0) saveDemoStore(store);
    return inserted;
  }

  const inserted = await withRlsClient(ctx.role, ctx.userId, async (client) => {
    let count = 0;
    for (const item of items) {
      const res = await client.query(
        `INSERT INTO stories (id, page_id, posted_at, permalink)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [item.id, item.page_id, item.posted_at, item.permalink]
      );
      count += res.rowCount ?? 0;
    }
    return count;
  });
  if (inserted > 0) invalidateCachePrefixes("stories:");
  return inserted;
}

export async function upsertMediaItems(
  ctx: AccessContext,
  items: Array<{
    id: string;
    page_id: string;
    media_product_type: string;
    media_type?: string | null;
    posted_at: string;
    permalink: string | null;
    caption: string | null;
  }>
): Promise<number> {
  assertWriteRole(ctx);
  if (items.length === 0) return 0;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const map = new Map(store.media.map((m) => [m.id, m]));
    let inserted = 0;
    const now = new Date().toISOString();
    for (const item of items) {
      const prev = map.get(item.id);
      if (prev) {
        prev.media_product_type =
          item.media_product_type || prev.media_product_type;
        if (item.media_type) prev.media_type = item.media_type;
        prev.permalink = item.permalink ?? prev.permalink;
        prev.caption = item.caption ?? prev.caption;
      } else {
        const created: MediaItem = {
          ...item,
          media_type: item.media_type ?? null,
          first_seen_at: now,
        };
        store.media.push(created);
        map.set(item.id, created);
        inserted++;
      }
    }
    saveDemoStore(store);
    return inserted;
  }

  const updated = await withRlsClient(ctx.role, ctx.userId, async (client) => {
    let count = 0;
    for (const item of items) {
      const res = await client.query(
        `INSERT INTO media (id, page_id, media_product_type, media_type, posted_at, permalink, caption)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           media_product_type = COALESCE(EXCLUDED.media_product_type, media.media_product_type),
           media_type = COALESCE(EXCLUDED.media_type, media.media_type),
           permalink = COALESCE(EXCLUDED.permalink, media.permalink),
           caption = COALESCE(EXCLUDED.caption, media.caption)`,
        [
          item.id,
          item.page_id,
          item.media_product_type,
          item.media_type ?? null,
          item.posted_at,
          item.permalink,
          item.caption,
        ]
      );
      count += res.rowCount ?? 0;
    }
    return count;
  });
  if (updated > 0) invalidateCachePrefixes("media:");
  return updated;
}

export async function insertMediaSnapshot(
  ctx: AccessContext,
  snap: {
    media_id: string;
    captured_at?: string;
    snapshot_bucket?: string | null;
    views: number | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    saved: number | null;
  }
): Promise<MediaSnapshot> {
  assertWriteRole(ctx);
  const capturedAt = snap.captured_at ?? new Date().toISOString();
  const bucket = snap.snapshot_bucket ?? null;

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    if (bucket) {
      const existing = store.mediaSnapshots.find(
        (s) => s.media_id === snap.media_id && s.snapshot_bucket === bucket
      );
      if (existing) {
        existing.captured_at = capturedAt;
        existing.views = snap.views ?? existing.views;
        existing.reach = snap.reach ?? existing.reach;
        existing.likes = snap.likes ?? existing.likes;
        existing.comments = snap.comments ?? existing.comments;
        existing.shares = snap.shares ?? existing.shares;
        existing.saved = snap.saved ?? existing.saved;
        saveDemoStore(store);
        return existing;
      }
    }
    const nextId =
      store.mediaSnapshots.reduce((max, s) => Math.max(max, s.id), 0) + 1;
    const created: MediaSnapshot = {
      id: nextId,
      media_id: snap.media_id,
      captured_at: capturedAt,
      snapshot_bucket: bucket,
      views: snap.views,
      reach: snap.reach,
      likes: snap.likes,
      comments: snap.comments,
      shares: snap.shares,
      saved: snap.saved,
    };
    store.mediaSnapshots.push(created);
    saveDemoStore(store);
    return created;
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const query = bucket
      ? `INSERT INTO media_snapshots (media_id, captured_at, snapshot_bucket, views, reach, likes, comments, shares, saved)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (media_id, snapshot_bucket) WHERE snapshot_bucket IS NOT NULL
         DO UPDATE SET
           captured_at = EXCLUDED.captured_at,
           views = COALESCE(EXCLUDED.views, media_snapshots.views),
           reach = COALESCE(EXCLUDED.reach, media_snapshots.reach),
           likes = COALESCE(EXCLUDED.likes, media_snapshots.likes),
           comments = COALESCE(EXCLUDED.comments, media_snapshots.comments),
           shares = COALESCE(EXCLUDED.shares, media_snapshots.shares),
           saved = COALESCE(EXCLUDED.saved, media_snapshots.saved)
         RETURNING *`
      : `INSERT INTO media_snapshots (media_id, captured_at, snapshot_bucket, views, reach, likes, comments, shares, saved)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`;

    const res = await client.query(query, [
      snap.media_id,
      capturedAt,
      bucket,
      snap.views,
      snap.reach,
      snap.likes,
      snap.comments,
      snap.shares,
      snap.saved,
    ]);
    const r = res.rows[0];
    invalidateCachePrefixes("media_snaps:");
    return {
      id: Number(r.id),
      media_id: r.media_id,
      captured_at: normalizeIso(r.captured_at),
      snapshot_bucket: r.snapshot_bucket ?? null,
      views: normalizeNullableNum(r.views),
      reach: normalizeNullableNum(r.reach),
      likes: normalizeNullableNum(r.likes),
      comments: normalizeNullableNum(r.comments),
      shares: normalizeNullableNum(r.shares),
      saved: normalizeNullableNum(r.saved),
    };
  });
}

export async function listStories(
  ctx: AccessContext,
  filter?: { pageId?: string; sinceIso?: string; untilIso?: string }
): Promise<Story[]> {
  if (useLocalDemoStore()) {
    return loadDemoStore().stories.filter((s) => {
      if (filter?.pageId && s.page_id !== filter.pageId) return false;
      if (filter?.sinceIso && s.posted_at < filter.sinceIso) return false;
      if (filter?.untilIso && s.posted_at >= filter.untilIso) return false;
      return true;
    });
  }
  const cacheKey = makeFilterKey("stories", filter);
  return cachedQuery(cacheKey, CACHE_TTL.tracking, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.sinceIso) {
        conds.push(`posted_at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      if (filter?.untilIso) {
        conds.push(`posted_at < $${i++}`);
        vals.push(filter.untilIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT id, page_id, posted_at, permalink, first_seen_at FROM stories ${where} ORDER BY posted_at DESC`,
        vals
      );
      return res.rows.map((r) => ({
        id: r.id,
        page_id: r.page_id,
        posted_at: normalizeIso(r.posted_at),
        permalink: r.permalink,
        first_seen_at: normalizeIso(r.first_seen_at),
      }));
    })
  );
}

export async function listMedia(
  ctx: AccessContext,
  filter?: {
    pageId?: string;
    productType?: string;
    sinceIso?: string;
    untilIso?: string;
  }
): Promise<MediaItem[]> {
  if (useLocalDemoStore()) {
    return loadDemoStore().media.filter((m) => {
      if (filter?.pageId && m.page_id !== filter.pageId) return false;
      if (filter?.productType && m.media_product_type !== filter.productType)
        return false;
      if (filter?.sinceIso && m.posted_at < filter.sinceIso) return false;
      if (filter?.untilIso && m.posted_at >= filter.untilIso) return false;
      return true;
    });
  }
  const cacheKey = makeFilterKey("media", filter);
  return cachedQuery(cacheKey, CACHE_TTL.tracking, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.productType) {
        conds.push(`media_product_type = $${i++}`);
        vals.push(filter.productType);
      }
      if (filter?.sinceIso) {
        conds.push(`posted_at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      if (filter?.untilIso) {
        conds.push(`posted_at < $${i++}`);
        vals.push(filter.untilIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT id, page_id, media_product_type, media_type, posted_at, permalink, caption, first_seen_at FROM media ${where} ORDER BY posted_at DESC`,
        vals
      );
      return res.rows.map((r) => ({
        id: r.id,
        page_id: r.page_id,
        media_product_type: r.media_product_type,
        media_type: r.media_type ?? null,
        posted_at: normalizeIso(r.posted_at),
        permalink: r.permalink,
        caption: r.caption,
        first_seen_at: normalizeIso(r.first_seen_at),
      }));
    })
  );
}

export async function listMediaSnapshots(
  ctx: AccessContext,
  filter?: { mediaIds?: string[]; sinceIso?: string }
): Promise<MediaSnapshot[]> {
  if (useLocalDemoStore()) {
    const idSet = filter?.mediaIds ? new Set(filter.mediaIds) : null;
    return loadDemoStore().mediaSnapshots.filter((s) => {
      if (idSet && !idSet.has(s.media_id)) return false;
      if (filter?.sinceIso && s.captured_at < filter.sinceIso) return false;
      return true;
    });
  }
  const cacheKey = makeFilterKey("media_snaps", filter);
  return cachedQuery(cacheKey, CACHE_TTL.tracking, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.mediaIds && filter.mediaIds.length > 0) {
        conds.push(`media_id = ANY($${i++})`);
        vals.push(filter.mediaIds);
      }
      if (filter?.sinceIso) {
        conds.push(`captured_at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT id, media_id, captured_at, snapshot_bucket, views, reach, likes, comments, shares, saved
         FROM media_snapshots ${where} ORDER BY captured_at ASC`,
        vals
      );
      return res.rows.map((r) => ({
        id: Number(r.id),
        media_id: r.media_id,
        captured_at: normalizeIso(r.captured_at),
        snapshot_bucket: r.snapshot_bucket ?? null,
        views: normalizeNullableNum(r.views),
        reach: normalizeNullableNum(r.reach),
        likes: normalizeNullableNum(r.likes),
        comments: normalizeNullableNum(r.comments),
        shares: normalizeNullableNum(r.shares),
        saved: normalizeNullableNum(r.saved),
      }));
    })
  );
}

// =============================================================================
// FOLLOWER SNAPSHOTS
// =============================================================================

export async function insertFollowerSnapshot(
  ctx: AccessContext,
  snap: {
    page_id: string;
    captured_at?: string;
    followers_count: number | null;
  }
): Promise<FollowerSnapshot> {
  assertWriteRole(ctx);
  const capturedAt = snap.captured_at ?? new Date().toISOString();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const nextId =
      store.followerSnapshots.reduce((max, s) => Math.max(max, s.id), 0) + 1;
    const created: FollowerSnapshot = {
      id: nextId,
      page_id: snap.page_id,
      captured_at: capturedAt,
      followers_count: snap.followers_count,
    };
    store.followerSnapshots.push(created);
    saveDemoStore(store);
    return created;
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `INSERT INTO follower_snapshots (page_id, captured_at, followers_count)
       VALUES ($1, $2, $3) RETURNING *`,
      [snap.page_id, capturedAt, snap.followers_count]
    );
    const r = res.rows[0];
    invalidateCachePrefixes("follower_snaps:");
    return {
      id: Number(r.id),
      page_id: r.page_id,
      captured_at: normalizeIso(r.captured_at),
      followers_count: normalizeNullableNum(r.followers_count),
    };
  });
}

export async function listFollowerSnapshots(
  ctx: AccessContext,
  filter?: { pageId?: string; sinceIso?: string }
): Promise<FollowerSnapshot[]> {
  if (useLocalDemoStore()) {
    return loadDemoStore()
      .followerSnapshots.filter((s) => {
        if (filter?.pageId && s.page_id !== filter.pageId) return false;
        if (filter?.sinceIso && s.captured_at < filter.sinceIso) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
      );
  }

  const cacheKey = makeFilterKey("follower_snaps", filter);
  return cachedQuery(cacheKey, CACHE_TTL.pages, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.sinceIso) {
        conds.push(`captured_at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT id, page_id, captured_at, followers_count
         FROM follower_snapshots ${where} ORDER BY captured_at ASC`,
        vals
      );
      return res.rows.map((r) => ({
        id: Number(r.id),
        page_id: r.page_id,
        captured_at: normalizeIso(r.captured_at),
        followers_count: normalizeNullableNum(r.followers_count),
      }));
    })
  );
}

// =============================================================================
// DAILY RECORDS
// =============================================================================

export async function listDailyRecords(
  ctx: AccessContext,
  filter?: {
    pageId?: string;
    pageIds?: string[];
    startDate?: string;
    endDate?: string;
    status?: string;
  }
): Promise<DailyRecord[]> {
  if (useLocalDemoStore()) {
    const idSet = filter?.pageIds?.length ? new Set(filter.pageIds) : null;
    return loadDemoStore()
      .dailyRecords.filter((d) => {
        if (filter?.pageId && d.page_id !== filter.pageId) return false;
        if (idSet && !idSet.has(d.page_id)) return false;
        if (filter?.startDate && d.date < filter.startDate) return false;
        if (filter?.endDate && d.date > filter.endDate) return false;
        if (filter?.status && d.status !== filter.status) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  const cacheKey = makeFilterKey("daily_records", filter);
  return cachedQuery(cacheKey, CACHE_TTL.tracking, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.pageIds?.length) {
        conds.push(`page_id = ANY($${i++})`);
        vals.push(filter.pageIds);
      }
      if (filter?.startDate) {
        conds.push(`date >= $${i++}`);
        vals.push(filter.startDate);
      }
      if (filter?.endDate) {
        conds.push(`date <= $${i++}`);
        vals.push(filter.endDate);
      }
      if (filter?.status) {
        conds.push(`status = $${i++}`);
        vals.push(filter.status);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT * FROM daily_records ${where} ORDER BY date DESC`,
        vals
      );
      return res.rows.map((r) => ({
        id: r.id,
        page_id: r.page_id,
        date: normalizePgDate(r.date),
        stories_count: Number(r.stories_count),
        reels_count: Number(r.reels_count),
        story_min: Number(r.story_min),
        reel_min: Number(r.reel_min),
        reel_views_that_day: normalizeNullableNum(r.reel_views_that_day),
        status: r.status,
        story_ids: r.story_ids ?? [],
        reel_ids: r.reel_ids ?? [],
        locked_at: normalizeNullableIso(r.locked_at),
        created_at: normalizeIso(r.created_at),
        updated_at: normalizeIso(r.updated_at),
      }));
    })
  );
}

export async function saveDailyRecord(
  ctx: AccessContext,
  record: Omit<DailyRecord, "id" | "created_at" | "updated_at">,
  options?: { allowBackfill?: boolean }
): Promise<DailyRecord> {
  assertWriteRole(ctx);
  const now = new Date().toISOString();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const existing = store.dailyRecords.find(
      (d) => d.page_id === record.page_id && d.date === record.date
    );
    if (existing) {
      if (existing.locked_at && !options?.allowBackfill) {
        throw new Error(
          `Daily record for ${record.date} is locked and cannot be overwritten outside an admin backfill.`
        );
      }
      Object.assign(existing, record, { updated_at: now });
      saveDemoStore(store);
      return existing;
    }
    const created: DailyRecord = {
      id: crypto.randomUUID(),
      ...record,
      created_at: now,
      updated_at: now,
    };
    store.dailyRecords.push(created);
    saveDemoStore(store);
    return created;
  }

  return withRlsClient(
    ctx.role,
    ctx.userId,
    async (client) => {
      const res = await client.query(
        `INSERT INTO daily_records (
           page_id, date, stories_count, reels_count, story_min, reel_min,
           reel_views_that_day, status, story_ids, reel_ids, locked_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (page_id, date) DO UPDATE SET
           stories_count = EXCLUDED.stories_count,
           reels_count = EXCLUDED.reels_count,
           story_min = EXCLUDED.story_min,
           reel_min = EXCLUDED.reel_min,
           reel_views_that_day = EXCLUDED.reel_views_that_day,
           status = EXCLUDED.status,
           story_ids = EXCLUDED.story_ids,
           reel_ids = EXCLUDED.reel_ids,
           locked_at = EXCLUDED.locked_at,
           updated_at = NOW()
         RETURNING *`,
        [
          record.page_id,
          record.date,
          record.stories_count,
          record.reels_count,
          record.story_min,
          record.reel_min,
          record.reel_views_that_day,
          record.status,
          record.story_ids,
          record.reel_ids,
          record.locked_at,
        ]
      );
      const r = res.rows[0];
      invalidateCachePrefixes("daily_records:");
      return {
        id: r.id,
        page_id: r.page_id,
        date: normalizePgDate(r.date),
        stories_count: Number(r.stories_count),
        reels_count: Number(r.reels_count),
        story_min: Number(r.story_min),
        reel_min: Number(r.reel_min),
        reel_views_that_day: normalizeNullableNum(r.reel_views_that_day),
        status: r.status,
        story_ids: r.story_ids ?? [],
        reel_ids: r.reel_ids ?? [],
        locked_at: normalizeNullableIso(r.locked_at),
        created_at: normalizeIso(r.created_at),
        updated_at: normalizeIso(r.updated_at),
      };
    },
    { allowBackfill: options?.allowBackfill }
  );
}

// =============================================================================
// MONTHLY SNAPSHOTS (LOCKED MONTH-END ARCHIVE FOR YEAR-OVER-YEAR REPORTING)
// =============================================================================

export async function listMonthlySnapshots(
  ctx: AccessContext,
  filter?: {
    pageId?: string;
    year?: number;
    years?: number[];
    month?: number;
  }
): Promise<MonthlySnapshot[]> {
  if (useLocalDemoStore()) {
    const yearSet = filter?.years ? new Set(filter.years) : null;
    return loadDemoStore()
      .monthlySnapshots.filter((ms) => {
        if (filter?.pageId && ms.page_id !== filter.pageId) return false;
        if (filter?.year !== undefined && ms.year !== filter.year) return false;
        if (yearSet && !yearSet.has(ms.year)) return false;
        if (filter?.month !== undefined && ms.month !== filter.month)
          return false;
        return true;
      })
      .sort((a, b) => a.year - b.year || a.month - b.month);
  }

  const cacheKey = makeFilterKey("monthly_snaps", filter);
  return cachedQuery(cacheKey, CACHE_TTL.monthly, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.year !== undefined) {
        conds.push(`year = $${i++}`);
        vals.push(filter.year);
      }
      if (filter?.years && filter.years.length > 0) {
        conds.push(`year = ANY($${i++})`);
        vals.push(filter.years);
      }
      if (filter?.month !== undefined) {
        conds.push(`month = $${i++}`);
        vals.push(filter.month);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT * FROM monthly_snapshots ${where} ORDER BY year ASC, month ASC`,
        vals
      );
      return res.rows.map((r) => ({
        id: r.id,
        page_id: r.page_id,
        year: Number(r.year),
        month: Number(r.month),
        cycle_start: normalizePgDate(r.cycle_start),
        cycle_end: normalizePgDate(r.cycle_end),
        reels_published: Number(r.reels_published),
        stories_published: Number(r.stories_published),
        month_end_reel_views: normalizeNullableNum(r.month_end_reel_views),
        month_end_views_gained: normalizeNullableNum(r.month_end_views_gained),
        month_end_reach: normalizeNullableNum(r.month_end_reach),
        followers_start: normalizeNullableNum(r.followers_start),
        followers_end: normalizeNullableNum(r.followers_end),
        followers_gained: normalizeNullableNum(r.followers_gained),
        days_complete: Number(r.days_complete),
        days_partial: Number(r.days_partial),
        days_missed: Number(r.days_missed),
        days_incomplete: Number(r.days_incomplete),
        completion_pct: normalizeNullableNum(r.completion_pct),
        locked_at: normalizeIso(r.locked_at),
        created_at: normalizeIso(r.created_at),
        updated_at: normalizeIso(r.updated_at),
      }));
    })
  );
}

export async function saveMonthlySnapshot(
  ctx: AccessContext,
  snap: Omit<MonthlySnapshot, "id" | "created_at" | "updated_at">,
  options?: { allowBackfill?: boolean }
): Promise<MonthlySnapshot> {
  assertWriteRole(ctx);
  const now = new Date().toISOString();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const existing = store.monthlySnapshots.find(
      (ms) =>
        ms.page_id === snap.page_id &&
        ms.year === snap.year &&
        ms.month === snap.month
    );
    if (existing) {
      if (existing.locked_at && !options?.allowBackfill) {
        throw new Error(
          `Monthly snapshot for ${snap.year}-${String(snap.month).padStart(2, "0")} is locked and cannot be overwritten outside an admin backfill.`
        );
      }
      Object.assign(existing, snap, { updated_at: now });
      saveDemoStore(store);
      return existing;
    }
    const created: MonthlySnapshot = {
      id: crypto.randomUUID(),
      ...snap,
      created_at: now,
      updated_at: now,
    };
    store.monthlySnapshots.push(created);
    saveDemoStore(store);
    return created;
  }

  return withRlsClient(
    ctx.role,
    ctx.userId,
    async (client) => {
      const res = await client.query(
        `INSERT INTO monthly_snapshots (
           page_id, year, month, cycle_start, cycle_end,
           reels_published, stories_published,
           month_end_reel_views, month_end_views_gained, month_end_reach,
           followers_start, followers_end, followers_gained,
           days_complete, days_partial, days_missed, days_incomplete,
           completion_pct, locked_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (page_id, year, month) DO UPDATE SET
           cycle_start = EXCLUDED.cycle_start,
           cycle_end = EXCLUDED.cycle_end,
           reels_published = EXCLUDED.reels_published,
           stories_published = EXCLUDED.stories_published,
           month_end_reel_views = EXCLUDED.month_end_reel_views,
           month_end_views_gained = EXCLUDED.month_end_views_gained,
           month_end_reach = EXCLUDED.month_end_reach,
           followers_start = EXCLUDED.followers_start,
           followers_end = EXCLUDED.followers_end,
           followers_gained = EXCLUDED.followers_gained,
           days_complete = EXCLUDED.days_complete,
           days_partial = EXCLUDED.days_partial,
           days_missed = EXCLUDED.days_missed,
           days_incomplete = EXCLUDED.days_incomplete,
           completion_pct = EXCLUDED.completion_pct,
           locked_at = EXCLUDED.locked_at,
           updated_at = NOW()
         RETURNING *`,
        [
          snap.page_id,
          snap.year,
          snap.month,
          snap.cycle_start,
          snap.cycle_end,
          snap.reels_published,
          snap.stories_published,
          snap.month_end_reel_views,
          snap.month_end_views_gained,
          snap.month_end_reach,
          snap.followers_start,
          snap.followers_end,
          snap.followers_gained,
          snap.days_complete,
          snap.days_partial,
          snap.days_missed,
          snap.days_incomplete,
          snap.completion_pct,
          snap.locked_at,
        ]
      );
      const r = res.rows[0];
      invalidateCachePrefixes("monthly_snaps:");
      return {
        id: r.id,
        page_id: r.page_id,
        year: Number(r.year),
        month: Number(r.month),
        cycle_start: normalizePgDate(r.cycle_start),
        cycle_end: normalizePgDate(r.cycle_end),
        reels_published: Number(r.reels_published),
        stories_published: Number(r.stories_published),
        month_end_reel_views: normalizeNullableNum(r.month_end_reel_views),
        month_end_views_gained: normalizeNullableNum(r.month_end_views_gained),
        month_end_reach: normalizeNullableNum(r.month_end_reach),
        followers_start: normalizeNullableNum(r.followers_start),
        followers_end: normalizeNullableNum(r.followers_end),
        followers_gained: normalizeNullableNum(r.followers_gained),
        days_complete: Number(r.days_complete),
        days_partial: Number(r.days_partial),
        days_missed: Number(r.days_missed),
        days_incomplete: Number(r.days_incomplete),
        completion_pct: normalizeNullableNum(r.completion_pct),
        locked_at: normalizeIso(r.locked_at),
        created_at: normalizeIso(r.created_at),
        updated_at: normalizeIso(r.updated_at),
      };
    },
    { allowBackfill: options?.allowBackfill }
  );
}

// =============================================================================
// SYNC LOGS, TOKEN LOGS, ALERTS
// =============================================================================

export async function insertSyncLog(
  ctx: AccessContext,
  log: Omit<SyncLog, "id">
): Promise<SyncLog> {
  assertWriteRole(ctx);
  const safeError = log.error ? redactSecrets(log.error) : null;
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const id = store.syncLogs.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const created: SyncLog = { id, ...log, error: safeError };
    store.syncLogs.unshift(created);
    saveDemoStore(store);
    return created;
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `INSERT INTO sync_logs (page_id, job, started_at, finished_at, ok, items_fetched, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        log.page_id,
        log.job,
        log.started_at,
        log.finished_at,
        log.ok,
        log.items_fetched,
        safeError,
      ]
    );
    const r = res.rows[0];
    invalidateCachePrefixes("sync_logs:");
    return {
      id: Number(r.id),
      page_id: r.page_id,
      job: r.job,
      started_at: normalizeIso(r.started_at),
      finished_at: normalizeIso(r.finished_at),
      ok: Boolean(r.ok),
      items_fetched: Number(r.items_fetched),
      error: r.error,
    };
  });
}

export async function listSyncLogs(
  ctx: AccessContext,
  filter?: { pageId?: string; sinceIso?: string; limit?: number }
): Promise<SyncLog[]> {
  if (useLocalDemoStore()) {
    let logs = loadDemoStore().syncLogs.filter((l) => {
      if (filter?.pageId && l.page_id !== filter.pageId) return false;
      if (filter?.sinceIso && l.started_at < filter.sinceIso) return false;
      return true;
    });
    logs = logs.sort(
      (a, b) =>
        new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
    );
    return filter?.limit ? logs.slice(0, filter.limit) : logs;
  }
  const cacheKey = makeFilterKey("sync_logs", filter);
  return cachedQuery(cacheKey, CACHE_TTL.logs, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.sinceIso) {
        conds.push(`started_at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const limitSql = filter?.limit ? `LIMIT ${Number(filter.limit)}` : "";
      const res = await client.query(
        `SELECT * FROM sync_logs ${where} ORDER BY started_at DESC ${limitSql}`,
        vals
      );
      return res.rows.map((r) => ({
        id: Number(r.id),
        page_id: r.page_id,
        job: r.job,
        started_at: normalizeIso(r.started_at),
        finished_at: normalizeIso(r.finished_at),
        ok: Boolean(r.ok),
        items_fetched: Number(r.items_fetched),
        error: r.error,
      }));
    })
  );
}

export async function insertTokenLog(
  ctx: AccessContext,
  log: { page_id: string; action: TokenAction; detail: string | null }
): Promise<TokenLog> {
  assertWriteRole(ctx);
  const at = new Date().toISOString();
  const safeDetail = log.detail ? redactSecrets(log.detail) : null;
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const id = store.tokenLogs.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const created: TokenLog = { id, ...log, detail: safeDetail, at };
    store.tokenLogs.unshift(created);
    saveDemoStore(store);
    return created;
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `INSERT INTO token_logs (page_id, action, at, detail) VALUES ($1,$2,$3,$4) RETURNING *`,
      [log.page_id, log.action, at, safeDetail]
    );
    const r = res.rows[0];
    invalidateCachePrefixes("token_logs:");
    return {
      id: Number(r.id),
      page_id: r.page_id,
      action: r.action,
      at: normalizeIso(r.at),
      detail: r.detail,
    };
  });
}

export async function listTokenLogs(
  ctx: AccessContext,
  filter?: { pageId?: string; sinceIso?: string; limit?: number }
): Promise<TokenLog[]> {
  if (useLocalDemoStore()) {
    let logs = loadDemoStore().tokenLogs.filter((l) => {
      if (filter?.pageId && l.page_id !== filter.pageId) return false;
      if (filter?.sinceIso && l.at < filter.sinceIso) return false;
      return true;
    });
    logs = logs.sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()
    );
    return filter?.limit ? logs.slice(0, filter.limit) : logs;
  }
  const cacheKey = makeFilterKey("token_logs", filter);
  return cachedQuery(cacheKey, CACHE_TTL.logs, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      if (filter?.sinceIso) {
        conds.push(`at >= $${i++}`);
        vals.push(filter.sinceIso);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const limitSql = filter?.limit ? `LIMIT ${Number(filter.limit)}` : "";
      const res = await client.query(
        `SELECT * FROM token_logs ${where} ORDER BY at DESC ${limitSql}`,
        vals
      );
      return res.rows.map((r) => ({
        id: Number(r.id),
        page_id: r.page_id,
        action: r.action,
        at: normalizeIso(r.at),
        detail: r.detail,
      }));
    })
  );
}

export async function listAlerts(
  ctx: AccessContext,
  filter?: { unresolvedOnly?: boolean; type?: AlertType; pageId?: string }
): Promise<AlertItem[]> {
  if (useLocalDemoStore()) {
    return loadDemoStore()
      .alerts.filter((a) => {
        if (filter?.unresolvedOnly && a.resolved_at !== null) return false;
        if (filter?.type && a.type !== filter.type) return false;
        if (filter?.pageId && a.page_id !== filter.pageId) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
  }
  const cacheKey = makeFilterKey("alerts", filter);
  return cachedQuery(cacheKey, CACHE_TTL.logs, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.unresolvedOnly) conds.push("resolved_at IS NULL");
      if (filter?.type) {
        conds.push(`type = $${i++}`);
        vals.push(filter.type);
      }
      if (filter?.pageId) {
        conds.push(`page_id = $${i++}`);
        vals.push(filter.pageId);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT * FROM alerts ${where} ORDER BY created_at DESC`,
        vals
      );
      return res.rows.map((r) => ({
        id: r.id,
        page_id: r.page_id,
        type: r.type,
        message: r.message,
        created_at: normalizeIso(r.created_at),
        resolved_at: normalizeNullableIso(r.resolved_at),
      }));
    })
  );
}

export async function raiseAlertIfEnabled(
  ctx: AccessContext,
  input: { page_id: string; type: AlertType; message: string }
): Promise<AlertItem | null> {
  assertWriteRole(ctx);
  const config = await getAppConfigPublic(SYSTEM_CTX);
  if (!config.alert_rules[input.type]) {
    return null;
  }

  // Deduplicate unresolved alert of same (page_id, type, message)
  const safeMessage = redactSecrets(input.message);
  const existing = await listAlerts(SYSTEM_CTX, {
    unresolvedOnly: true,
    type: input.type,
    pageId: input.page_id,
  });
  if (existing.some((a) => a.message === safeMessage)) {
    return existing[0];
  }

  const createdAt = new Date().toISOString();
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const alert: AlertItem = {
      id: crypto.randomUUID(),
      page_id: input.page_id,
      type: input.type,
      message: safeMessage,
      created_at: createdAt,
      resolved_at: null,
    };
    store.alerts.unshift(alert);
    saveDemoStore(store);
    return alert;
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `INSERT INTO alerts (page_id, type, message) VALUES ($1,$2,$3) RETURNING *`,
      [input.page_id, input.type, safeMessage]
    );
    const r = res.rows[0];
    invalidateCachePrefixes("alerts:");
    return {
      id: r.id,
      page_id: r.page_id,
      type: r.type,
      message: r.message,
      created_at: normalizeIso(r.created_at),
      resolved_at: normalizeNullableIso(r.resolved_at),
    };
  });
}

export async function resolveAlert(
  ctx: AccessContext,
  alertId: string,
  resolved: boolean
): Promise<AlertItem> {
  assertWriteRole(ctx);
  const resolvedAt = resolved ? new Date().toISOString() : null;
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const a = store.alerts.find((x) => x.id === alertId);
    if (!a) throw new Error("Alert not found");
    a.resolved_at = resolvedAt;
    saveDemoStore(store);
    return a;
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `UPDATE alerts SET resolved_at = $2 WHERE id = $1 RETURNING *`,
      [alertId, resolvedAt]
    );
    if (!res.rows[0]) throw new Error("Alert not found");
    const r = res.rows[0];
    invalidateCachePrefixes("alerts:");
    return {
      id: r.id,
      page_id: r.page_id,
      type: r.type,
      message: r.message,
      created_at: normalizeIso(r.created_at),
      resolved_at: normalizeNullableIso(r.resolved_at),
    };
  });
}

// =============================================================================
// TEAM PROFILES (Strict Super Admin Allowlist + Salted Scrypt Password Auth)
// =============================================================================

function toSafeProfile(r: {
  id: string;
  email: string;
  name: string;
  role: Profile["role"];
  status: Profile["status"];
  password_hash?: string | null;
  invited_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}): Profile {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    status: r.status,
    has_password: Boolean(r.password_hash),
    invited_by: r.invited_by,
    created_at: normalizeIso(r.created_at),
    updated_at: normalizeIso(r.updated_at),
  };
}

function toInternalProfile(r: {
  id: string;
  email: string;
  name: string;
  role: Profile["role"];
  status: Profile["status"];
  password_hash?: string | null;
  invited_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}): ProfileInternal {
  return {
    ...toSafeProfile(r),
    password_hash: r.password_hash ?? null,
  };
}

export async function listProfiles(ctx: AccessContext): Promise<Profile[]> {
  if (useLocalDemoStore()) {
    return [...loadDemoStore().profiles]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(toSafeProfile);
  }
  return cachedQuery("profiles:list", CACHE_TTL.profiles, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const res = await client.query(
        "SELECT * FROM profiles ORDER BY created_at ASC"
      );
      return res.rows.map(toSafeProfile);
    })
  );
}

/**
 * Server-only lookup by email including password_hash (NEVER expose to client).
 */
export async function getProfileAuthByEmail(
  email: string
): Promise<ProfileInternal | null> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return null;

  if (useLocalDemoStore()) {
    const match = loadDemoStore().profiles.find(
      (p) => p.email.toLowerCase() === emailLower
    );
    return match ? toInternalProfile(match) : null;
  }

  // Always read auth credentials live from Postgres (never serve stale password_hash from SWR cache)
  return withRlsClient("system", null, async (client) => {
    const res = await client.query(
      "SELECT * FROM profiles WHERE LOWER(email) = $1 LIMIT 1",
      [emailLower]
    );
    if (!res.rows[0]) return null;
    return toInternalProfile(res.rows[0]);
  });
}

/**
 * Strict email allowlist check: true ONLY if the email is already an authorized
 * Super Admin in `profiles` or matches ADMIN_BOOTSTRAP_EMAIL / empty-table bootstrap.
 */
export async function isAuthorizedAdminEmail(email: string): Promise<boolean> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return false;

  const bootstrapAdmin = (
    process.env.ADMIN_BOOTSTRAP_EMAIL ?? ""
  )
    .trim()
    .toLowerCase();
  if (bootstrapAdmin && emailLower === bootstrapAdmin) {
    return true;
  }

  const existing = await getProfileAuthByEmail(emailLower);
  if (existing) {
    return existing.role === "admin";
  }

  // Only allow first-ever bootstrap if literally zero admins exist yet
  if (useLocalDemoStore()) {
    return (
      loadDemoStore().profiles.filter((p) => p.role === "admin").length === 0
    );
  }
  return withRlsClient("system", null, async (client) => {
    const res = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM profiles WHERE role = 'admin'"
    );
    return Number(res.rows[0]?.cnt ?? 0) === 0;
  });
}

/**
 * Sets or resets a Super Admin's salted scrypt password hash and optionally
 * marks the profile active (when activated by the user on first login).
 */
export async function setProfilePassword(
  ctx: AccessContext,
  profileId: string,
  passwordHash: string | null,
  options?: { activate?: boolean }
): Promise<Profile> {
  assertWriteRole(ctx);
  const now = new Date().toISOString();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const target = store.profiles.find((p) => p.id === profileId);
    if (!target) throw new Error("Super Admin profile not found.");
    target.password_hash = passwordHash;
    if (options?.activate) {
      target.status = "active";
    } else if (passwordHash === null) {
      target.status = "invited";
    }
    target.updated_at = now;
    saveDemoStore(store);
    return toSafeProfile(target);
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const nextStatus = options?.activate
      ? "active"
      : passwordHash === null
        ? "invited"
        : null;
    const res = await client.query(
      `UPDATE profiles
          SET password_hash = $2,
              status = COALESCE($3, status),
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [profileId, passwordHash, nextStatus]
    );
    if (!res.rows[0]) throw new Error("Super Admin profile not found.");
    invalidateCachePrefixes("profiles:");
    return toSafeProfile(res.rows[0]);
  });
}

export async function findOrCreateProfileForUser(params: {
  id: string;
  email: string;
  name: string;
}): Promise<Profile | null> {
  const emailLower = params.email.trim().toLowerCase();
  const bootstrapAdmin = (
    process.env.ADMIN_BOOTSTRAP_EMAIL ?? ""
  ).trim().toLowerCase();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const byIdOrEmail = store.profiles.find(
      (p) => p.id === params.id || p.email.toLowerCase() === emailLower
    );
    if (byIdOrEmail) {
      if (byIdOrEmail.role !== "admin") return null;
      byIdOrEmail.id = params.id;
      byIdOrEmail.status = "active";
      if (params.name) byIdOrEmail.name = params.name;
      byIdOrEmail.updated_at = new Date().toISOString();
      saveDemoStore(store);
      return toSafeProfile(byIdOrEmail);
    }
    // Private workspace: only auto-bootstrap the very first Super Admin or ADMIN_BOOTSTRAP_EMAIL
    const canBootstrap =
      store.profiles.filter((p) => p.role === "admin").length === 0 ||
      (bootstrapAdmin !== "" && emailLower === bootstrapAdmin);
    if (!canBootstrap) return null;

    const created: ProfileInternal = {
      id: params.id,
      email: emailLower,
      name: params.name || emailLower.split("@")[0],
      role: "admin",
      status: "active",
      password_hash: null,
      invited_by: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.profiles.push(created);
    saveDemoStore(store);
    return toSafeProfile(created);
  }

  return withRlsClient("system", null, async (client) => {
    const existing = await client.query(
      "SELECT * FROM profiles WHERE id = $1 OR LOWER(email) = $2 LIMIT 1",
      [params.id, emailLower]
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      if (row.role !== "admin") return null;
      const updated = await client.query(
        `UPDATE profiles SET id = $1, status = 'active', name = COALESCE(NULLIF($2, ''), name), updated_at = NOW()
         WHERE id = $3 RETURNING *`,
        [params.id, params.name, row.id]
      );
      invalidateCachePrefixes("profiles:");
      return toSafeProfile(updated.rows[0]);
    }

    const countRes = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM profiles WHERE role = 'admin'"
    );
    const isFirstAdmin = Number(countRes.rows[0]?.cnt ?? 0) === 0;
    const canBootstrap =
      isFirstAdmin || (bootstrapAdmin !== "" && emailLower === bootstrapAdmin);
    if (!canBootstrap) return null;

    const ins = await client.query(
      `INSERT INTO profiles (id, email, name, role, status)
       VALUES ($1, $2, $3, 'admin', 'active') RETURNING *`,
      [params.id, emailLower, params.name || emailLower.split("@")[0]]
    );
    invalidateCachePrefixes("profiles:");
    return toSafeProfile(ins.rows[0]);
  });
}

export async function inviteTeamMember(
  ctx: AccessContext,
  input: {
    email: string;
    name: string;
    role: UserRole;
    password_hash?: string | null;
  }
): Promise<Profile> {
  assertWriteRole(ctx);
  const emailLower = input.email.trim().toLowerCase();
  const now = new Date().toISOString();

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const existing = store.profiles.find(
      (p) => p.email.toLowerCase() === emailLower
    );
    if (existing) {
      existing.name = input.name.trim() || existing.name;
      existing.role = input.role;
      if (input.password_hash !== undefined) {
        existing.password_hash = input.password_hash;
      }
      existing.updated_at = now;
      saveDemoStore(store);
      return toSafeProfile(existing);
    }
    const created: ProfileInternal = {
      id: `invite-${crypto.randomUUID()}`,
      email: emailLower,
      name: input.name.trim() || emailLower.split("@")[0],
      role: input.role,
      status: "invited",
      password_hash: input.password_hash ?? null,
      invited_by: ctx.userId,
      created_at: now,
      updated_at: now,
    };
    store.profiles.push(created);
    saveDemoStore(store);
    return toSafeProfile(created);
  }

  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      `INSERT INTO profiles (id, email, name, role, status, invited_by, password_hash)
       VALUES ($1, $2, $3, $4, 'invited', $5, $6)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         role = EXCLUDED.role,
         password_hash = COALESCE(EXCLUDED.password_hash, profiles.password_hash),
         updated_at = NOW()
       RETURNING *`,
      [
        `invite-${crypto.randomUUID()}`,
        emailLower,
        input.name.trim() || emailLower.split("@")[0],
        input.role,
        ctx.userId,
        input.password_hash ?? null,
      ]
    );
    invalidateCachePrefixes("profiles:");
    return toSafeProfile(res.rows[0]);
  });
}

export async function updateProfileRole(
  ctx: AccessContext,
  profileId: string,
  role: UserRole
): Promise<Profile> {
  assertWriteRole(ctx);
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const p = store.profiles.find((x) => x.id === profileId);
    if (!p) throw new Error("User not found");
    p.role = role;
    p.updated_at = new Date().toISOString();
    saveDemoStore(store);
    return toSafeProfile(p);
  }
  return withRlsClient(ctx.role, ctx.userId, async (client) => {
    const res = await client.query(
      "UPDATE profiles SET role = $2, updated_at = NOW() WHERE id = $1 RETURNING *",
      [profileId, role]
    );
    if (!res.rows[0]) throw new Error("User not found");
    invalidateCachePrefixes("profiles:");
    return toSafeProfile(res.rows[0]);
  });
}

export async function removeProfile(
  ctx: AccessContext,
  profileId: string
): Promise<void> {
  assertWriteRole(ctx);
  if (profileId === ctx.userId) {
    throw new Error("You cannot revoke your own active Super Admin session.");
  }
  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const admins = store.profiles.filter((p) => p.role === "admin");
    const target = store.profiles.find((p) => p.id === profileId);
    if (target?.role === "admin" && admins.length <= 1) {
      throw new Error("At least one Super Admin must remain authorized.");
    }
    store.profiles = store.profiles.filter((p) => p.id !== profileId);
    saveDemoStore(store);
    return;
  }
  await withRlsClient(ctx.role, ctx.userId, async (client) => {
    const countRes = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM profiles WHERE role = 'admin' AND id <> $1",
      [profileId]
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) === 0) {
      throw new Error("At least one Super Admin must remain authorized.");
    }
    await client.query("DELETE FROM profiles WHERE id = $1", [profileId]);
  });
  invalidateCachePrefixes("profiles:");
}

// =============================================================================
// APPEND-ONLY SECURITY AUDIT LOGS
// =============================================================================

export async function recordAuditLog(
  ctx: AccessContext,
  input: {
    actor_id?: string | null;
    actor_email?: string | null;
    action: string;
    target_type?: string | null;
    target_id?: string | null;
    summary: string;
    ip_address?: string | null;
    ok?: boolean;
  }
): Promise<AuditLog | null> {
  const safeSummary = redactSecrets(input.summary).slice(0, 1000);
  const createdAt = new Date().toISOString();
  const actorId = input.actor_id ?? ctx.userId ?? "system";
  const actorEmail = input.actor_email ?? null;
  const ok = input.ok !== false;

  try {
    if (useLocalDemoStore()) {
      const store = loadDemoStore();
      if (!Array.isArray(store.auditLogs)) store.auditLogs = [];
      const id = store.auditLogs.reduce((m, x) => Math.max(m, x.id), 0) + 1;
      const entry: AuditLog = {
        id,
        actor_id: actorId,
        actor_email: actorEmail,
        action: input.action,
        target_type: input.target_type ?? null,
        target_id: input.target_id ?? null,
        summary: safeSummary,
        ip_address: input.ip_address ?? null,
        ok,
        created_at: createdAt,
      };
      store.auditLogs.unshift(entry);
      if (store.auditLogs.length > 500) {
        store.auditLogs = store.auditLogs.slice(0, 500);
      }
      saveDemoStore(store);
      return entry;
    }

    return await withRlsClient("system", actorId, async (client) => {
      const res = await client.query(
        `INSERT INTO audit_logs (
          actor_id, actor_email, action, target_type, target_id,
          summary, ip_address, ok, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          actorId,
          actorEmail,
          input.action,
          input.target_type ?? null,
          input.target_id ?? null,
          safeSummary,
          input.ip_address ?? null,
          ok,
          createdAt,
        ]
      );
      const r = res.rows[0];
      invalidateCachePrefixes("audit_logs:");
      return {
        id: Number(r.id),
        actor_id: r.actor_id ?? null,
        actor_email: r.actor_email ?? null,
        action: String(r.action),
        target_type: r.target_type ?? null,
        target_id: r.target_id ?? null,
        summary: String(r.summary),
        ip_address: r.ip_address ?? null,
        ok: Boolean(r.ok),
        created_at: normalizeIso(r.created_at),
      };
    });
  } catch {
    // Audit logging must never crash primary workflows if audit_logs migration isn't applied yet
    return null;
  }
}

export async function listAuditLogs(
  ctx: AccessContext,
  filter?: { action?: string; limit?: number }
): Promise<AuditLog[]> {
  assertWriteRole(ctx);
  const limit = Math.max(1, Math.min(200, filter?.limit ?? 80));

  if (useLocalDemoStore()) {
    const store = loadDemoStore();
    const list = (store.auditLogs || []).filter((l) =>
      filter?.action ? l.action === filter.action : true
    );
    return list
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
      .slice(0, limit);
  }

  const cacheKey = makeFilterKey("audit_logs", { ...filter, limit });
  return cachedQuery(cacheKey, CACHE_TTL.logs, () =>
    withRlsClient(ctx.role, ctx.userId, async (client) => {
      const conds: string[] = [];
      const vals: unknown[] = [];
      let i = 1;
      if (filter?.action) {
        conds.push(`action = $${i++}`);
        vals.push(filter.action);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const res = await client.query(
        `SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ${limit}`,
        vals
      );
      return res.rows.map((r) => ({
        id: Number(r.id),
        actor_id: r.actor_id ?? null,
        actor_email: r.actor_email ?? null,
        action: String(r.action),
        target_type: r.target_type ?? null,
        target_id: r.target_id ?? null,
        summary: String(r.summary),
        ip_address: r.ip_address ?? null,
        ok: Boolean(r.ok),
        created_at: normalizeIso(r.created_at),
      }));
    })
  );
}
