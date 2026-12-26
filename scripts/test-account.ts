import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import {
  fetchAndValidateAccount,
  fetchLiveStories,
  fetchRecentMedia,
  fetchReelInsights,
} from "../src/lib/instagram/client";
import {
  getGraphBaseForToken,
  INSTAGRAM_CONFIG,
  isUnifiedLoginToken,
} from "../src/lib/instagram/config";

async function main() {
  const token = process.argv[2] || process.env.IG_TEST_TOKEN;

  if (!token) {
    console.error(
      "Usage:\n  npm run test-account -- <INSTAGRAM_OR_UNIFIED_ACCESS_TOKEN>\n  or set IG_TEST_TOKEN in your environment."
    );
    process.exit(1);
  }

  const isUnified = isUnifiedLoginToken(token);
  console.log("==========================================================");
  console.log(" PageTracker — Single Account Instagram API Diagnostic");
  console.log(
    ` Mode: ${isUnified ? "Meta 2026 Unified Login (System-User Token / SUAT)" : "Classic Instagram Login"}`
  );
  console.log(` Host: ${getGraphBaseForToken(token)}`);
  console.log(
    ` Scopes: ${(isUnified ? INSTAGRAM_CONFIG.unifiedScopes : INSTAGRAM_CONFIG.scopes).join(", ")}`
  );
  console.log("==========================================================\n");

  console.log(
    isUnified
      ? "1) GET /me/assigned_instagram_accounts (Unified Login SUAT discovery)"
      : "1) GET /me?fields=id,user_id,username,account_type,followers_count"
  );
  const me = await fetchAndValidateAccount(token);
  console.log(JSON.stringify(me, null, 2));
  console.log("");

  console.log(
    isUnified
      ? `2) GET /${me.user_id}/stories?fields=id,media_type,timestamp,permalink`
      : "2) GET /me/stories?fields=id,media_type,timestamp,permalink"
  );
  const stories = await fetchLiveStories(token, 2, me.user_id);
  console.log(`Live stories count: ${stories.length}`);
  if (stories.length > 0) {
    console.log(
      "Sample stories (up to 5):",
      JSON.stringify(stories.slice(0, 5), null, 2)
    );
  }
  console.log("");

  console.log(
    isUnified
      ? `3) GET /${me.user_id}/media (filtering media_product_type = REELS)`
      : "3) GET /me/media (filtering media_product_type = REELS)"
  );
  const media = await fetchRecentMedia(token, {
    maxPages: 2,
    igUserId: me.user_id,
  });
  const reels = media.filter((m) => m.media_product_type === "REELS");
  console.log(`Total recent media: ${media.length} | Reels found: ${reels.length}`);

  if (reels.length === 0) {
    console.log("No Reels found on this account yet; skipping /{media-id}/insights.");
    return;
  }

  const latestReel = reels[0];
  console.log("\n4) GET /{media-id}/insights for latest Reel:");
  console.log(
    JSON.stringify(
      {
        id: latestReel.id,
        timestamp: latestReel.timestamp,
        permalink: latestReel.permalink,
        caption: latestReel.caption?.slice(0, 120) ?? null,
      },
      null,
      2
    )
  );

  const insights = await fetchReelInsights(latestReel.id, token);
  console.log("Insights (null = no data returned by API, never coerced to 0):");
  console.log(JSON.stringify(insights, null, 2));
  console.log("\nVerification succeeded.");
}

main().catch((err) => {
  console.error("\nInstagram API check failed:");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
