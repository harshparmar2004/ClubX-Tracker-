export type UserRole = "admin" | "viewer";
export type ProfileStatus = "active" | "invited";
export type PageStatus = "active" | "paused" | "error";
export type AccountType = "BUSINESS" | "MEDIA_CREATOR" | "CREATOR";
export type DailyStatus = "complete" | "partial" | "missed" | "incomplete";
export type ContentKind = "reel" | "carousel" | "post";
export type TokenAction = "refresh" | "fail" | "expire_warning";
export type TokenKind = "unified_suat" | "instagram_login";
export type AlertType =
  | "missed_day"
  | "token_expiring"
  | "token_failed"
  | "sync_failed";

export interface Profile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: ProfileStatus;
  has_password?: boolean;
  invited_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Server-only profile row including salted scrypt password_hash (NEVER sent to client) */
export interface ProfileInternal extends Profile {
  password_hash?: string | null;
}

export interface AlertRules {
  missed_day: boolean;
  token_expiring: boolean;
  token_failed: boolean;
  sync_failed: boolean;
}

export interface AppConfig {
  id: number;
  meta_app_id: string | null;
  encrypted_meta_app_secret: string | null;
  redirect_uri: string;
  timezone: string;
  /** Daily posting deadline hour in configured timezone (1–24; 22 = 10:00 PM, 24 = Midnight) */
  daily_cutoff_hour: number;
  /** Target manager check time in HH:MM 24h format (e.g. "22:30" = 10:30 PM) */
  manager_review_time: string;
  day_grace_hours: number;
  month_start_day: number;
  default_story_min: number;
  default_reel_min: number;
  /** Optional daily Posts/Carousels target (0 = tracked only, non-blocking) */
  default_post_min: number;
  sync_frequency_minutes: number;
  alert_rules: AlertRules;
  updated_at: string;
}

/** Safe version of AppConfig for API responses — NEVER includes encrypted secret */
export interface AppConfigPublic {
  id: number;
  meta_app_id: string | null;
  has_meta_app_secret: boolean;
  masked_meta_app_secret: string;
  redirect_uri: string;
  timezone: string;
  daily_cutoff_hour: number;
  manager_review_time: string;
  day_grace_hours: number;
  month_start_day: number;
  default_story_min: number;
  default_reel_min: number;
  /** Optional daily Posts/Carousels target (0 = tracked only, non-blocking) */
  default_post_min: number;
  sync_frequency_minutes: number;
  alert_rules: AlertRules;
  updated_at: string;
}

/** Internal page row (server-only; includes encrypted_token) */
export interface PageInternal {
  id: string;
  city_name: string;
  owner_label: string;
  ig_user_id: string | null;
  username: string | null;
  account_type: AccountType | null;
  encrypted_token: string | null;
  token_kind?: TokenKind | null;
  token_fingerprint?: string | null;
  token_issued_at: string | null;
  token_expires_at: string | null;
  status: PageStatus;
  last_sync_at: string | null;
  last_error: string | null;
  story_min: number | null;
  reel_min: number | null;
  post_min: number | null;
  monthly_views_target: number | null;
  created_at: string;
  updated_at: string;
}

/** Client-safe page projection — NEVER contains encrypted_token */
export interface PageSafe {
  id: string;
  city_name: string;
  owner_label: string;
  ig_user_id: string | null;
  username: string | null;
  account_type: AccountType | null;
  is_connected: boolean;
  token_kind?: TokenKind | null;
  token_fingerprint?: string | null;
  token_issued_at: string | null;
  token_expires_at: string | null;
  status: PageStatus;
  last_sync_at: string | null;
  last_error: string | null;
  story_min: number | null;
  reel_min: number | null;
  post_min: number | null;
  monthly_views_target: number | null;
  created_at: string;
  updated_at: string;
}

export interface Story {
  id: string;
  page_id: string;
  posted_at: string;
  permalink: string | null;
  first_seen_at: string;
}

export interface MediaItem {
  id: string;
  page_id: string;
  media_product_type: string;
  /** Instagram Graph API media_type: VIDEO | CAROUSEL_ALBUM | IMAGE */
  media_type?: string | null;
  posted_at: string;
  permalink: string | null;
  caption: string | null;
  first_seen_at: string;
}

export interface MediaSnapshot {
  id: number;
  media_id: string;
  captured_at: string;
  /** Optional dedupe bucket: "d:YYYY-MM-DD" for <=30d reels, "m:YYYY-MM" for >30d reels */
  snapshot_bucket?: string | null;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saved: number | null;
}

export interface MonthlySnapshot {
  id: string;
  page_id: string;
  year: number;
  month: number;
  cycle_start: string;
  cycle_end: string;
  reels_published: number;
  stories_published: number;
  /** Views on reels published in this month, frozen at month-end for fair YoY comparison */
  month_end_reel_views: number | null;
  /** Total views gained across ALL reels (incl. older reels) during this month */
  month_end_views_gained: number | null;
  /** Reach across reels published in this month, frozen at month-end */
  month_end_reach: number | null;
  followers_start: number | null;
  followers_end: number | null;
  followers_gained: number | null;
  days_complete: number;
  days_partial: number;
  days_missed: number;
  days_incomplete: number;
  completion_pct: number | null;
  locked_at: string;
  created_at: string;
  updated_at: string;
}

export interface FollowerSnapshot {
  id: number;
  page_id: string;
  captured_at: string;
  followers_count: number | null;
}

export interface DailyRecord {
  id: string;
  page_id: string;
  date: string; // YYYY-MM-DD in configured timezone
  stories_count: number;
  reels_count: number;
  story_min: number;
  reel_min: number;
  reel_views_that_day: number | null;
  status: DailyStatus;
  story_ids: string[];
  reel_ids: string[];
  locked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncLog {
  id: number;
  page_id: string;
  job: string;
  started_at: string;
  finished_at: string;
  ok: boolean;
  items_fetched: number;
  error: string | null;
}

export interface TokenLog {
  id: number;
  page_id: string;
  action: TokenAction;
  at: string;
  detail: string | null;
}

export interface AlertItem {
  id: string;
  page_id: string;
  type: AlertType;
  message: string;
  created_at: string;
  resolved_at: string | null;
}

export interface AuditLog {
  id: number;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  summary: string;
  ip_address: string | null;
  ok: boolean;
  created_at: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  authMode: "neon" | "demo";
}
