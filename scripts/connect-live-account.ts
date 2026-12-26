import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import {
  createOrUpsertPage,
  insertTokenLog,
  recordAuditLog,
  updateAppConfig,
} from "../src/lib/db/repository";
import { fetchAndValidateAccount } from "../src/lib/instagram/client";
import { syncSinglePage } from "../src/lib/jobs/sync-hourly";

async function main() {
  const token = (process.argv[2] || "").trim();
  const cityName = (process.argv[3] || "Clubbing Cult").trim();
  const ownerLabel = (process.argv[4] || "Harsh Parmar").trim();
  const metaAppId = (process.argv[5] || "").trim();

  if (!token) {
    console.error(
      'Usage: npx tsx scripts/connect-live-account.ts "<META_ACCESS_TOKEN>" "<CITY_NAME>" "<HANDLER_NAME>" "[META_APP_ID]"'
    );
    process.exit(1);
  }

  const ctx = { role: "system" as const, userId: "local-super-admin-1" };

  if (metaAppId) {
    await updateAppConfig(ctx, { meta_app_id: metaAppId });
  }

  console.log("1) Live-verifying Meta access token against official Graph API...");
  const me = await fetchAndValidateAccount(token);
  console.log(
    `   Verified: @${me.username} (IG ID: ${me.user_id}, type: ${me.account_type}, followers: ${me.followers_count ?? "null"}, kind: ${me.token_kind}, never_expires: ${Boolean(me.never_expires)})`
  );

  console.log("2) Encrypting token (AES-256-GCM) & saving page into live vault...");
  const saved = await createOrUpsertPage(ctx, {
    city_name: cityName,
    owner_label: ownerLabel,
    ig_user_id: me.user_id,
    username: me.username,
    account_type: me.account_type,
    access_token_plaintext: token,
    token_kind: me.never_expires ? "unified_suat" : "instagram_login",
    token_issued_at: new Date().toISOString(),
    token_expires_at: me.never_expires
      ? null
      : new Date(Date.now() + 60 * 86_400_000).toISOString(),
    status: "active",
  });

  await insertTokenLog(ctx, {
    page_id: saved.id,
    action: "refresh",
    detail: `Verified, AES-256-GCM encrypted & connected live ${me.never_expires ? "Unified Login SUAT" : "Instagram Login token"} for @${me.username} (ID ${me.user_id}, ${saved.token_fingerprint ?? "verified"}).`,
  });

  await recordAuditLog(ctx, {
    actor_email: process.env.ADMIN_BOOTSTRAP_EMAIL || "admin@pagetracker.local",
    action: "page.token_saved",
    target_type: "page",
    target_id: saved.id,
    summary: `Connected live page ${saved.city_name} (handler: ${saved.owner_label}, @${me.username}, IG ID ${me.user_id}, ${saved.token_fingerprint ?? "verified"}).`,
    ip_address: "127.0.0.1",
    ok: true,
  });

  console.log("3) Running initial live sync (stories, reels, live links, followers & insights)...");
  const syncResult = await syncSinglePage(saved.id, {
    jobName: "initial-sync",
    forceAllSnapshots: true,
  });
  console.log("   Sync result:", JSON.stringify(syncResult, null, 2));
}

main().catch((err) => {
  console.error("Failed to connect live account:", err instanceof Error ? err.message : err);
  process.exit(1);
});
