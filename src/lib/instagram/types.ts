import type { AccountType } from "@/lib/db/types";

export interface InstagramApiErrorBody {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
  error_type?: string;
  code?: number;
  error_message?: string;
}

export class InstagramApiError extends Error {
  status: number;
  code?: number;
  subcode?: number;
  type?: string;
  isRateLimit: boolean;
  isAuthError: boolean;

  constructor(params: {
    message: string;
    status: number;
    code?: number;
    subcode?: number;
    type?: string;
    isRateLimit?: boolean;
    isAuthError?: boolean;
  }) {
    super(params.message);
    this.name = "InstagramApiError";
    this.status = params.status;
    this.code = params.code;
    this.subcode = params.subcode;
    this.type = params.type;
    this.isRateLimit = Boolean(params.isRateLimit);
    this.isAuthError = Boolean(params.isAuthError);
  }
}

export type InstagramTokenKind = "instagram_login" | "unified_suat";

export interface InstagramMeResponse {
  id: string;
  user_id: string;
  username: string;
  account_type: AccountType;
  raw_account_type: string;
  followers_count: number | null;
  token_kind?: InstagramTokenKind;
  never_expires?: boolean;
  assigned_accounts?: Array<{
    id: string;
    username: string;
    followers_count: number | null;
  }>;
}

export interface InstagramShortTokenResponse {
  access_token: string;
  user_id: string;
  permissions?: string[];
}

export interface InstagramLongTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface InstagramStoryItem {
  id: string;
  media_type?: string;
  timestamp: string;
  permalink: string | null;
}

export interface InstagramMediaItem {
  id: string;
  media_type?: string;
  media_product_type: string;
  timestamp: string;
  permalink: string | null;
  caption: string | null;
  like_count?: number | null;
  comments_count?: number | null;
}

export interface ReelInsightsResult {
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saved: number | null;
  rawMetricsReturned: string[];
  emptyDataset: boolean;
}

export interface PermissionCheckItem {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  fixHint?: string;
}

export interface AccountPermissionsReport {
  overallOk: boolean;
  checkedAt: string;
  checks: PermissionCheckItem[];
}
