import type { DailyStatus } from "@/lib/db/types";

export type DailyLevelCode =
  | "target_complete"
  | "almost_there"
  | "in_progress"
  | "not_started";

export interface DailyLevelInfo {
  level: 1 | 2 | 3 | 4;
  code: DailyLevelCode;
  label: string;
  shortLabel: string;
  tone: "success" | "accent" | "warning" | "danger";
}

export type MonthlyTierCode = "S" | "A" | "B" | "C" | "NA";

export interface MonthlyLevelInfo {
  level: 0 | 1 | 2 | 3 | 4;
  tier: MonthlyTierCode;
  label: string;
  shortLabel: string;
  tone: "success" | "accent" | "warning" | "danger" | "incomplete";
}

/**
 * Computes capped daily completion percentage (0..100) from Story + Reel minimums.
 */
export function computeDailyWorkPercent(params: {
  storiesCount: number;
  storyMin: number;
  reelsCount: number;
  reelMin: number;
}): number {
  const targetTotal = Math.max(0, params.storyMin) + Math.max(0, params.reelMin);
  if (targetTotal <= 0) return 100;
  const doneCapped =
    Math.min(Math.max(0, params.storiesCount), Math.max(0, params.storyMin)) +
    Math.min(Math.max(0, params.reelsCount), Math.max(0, params.reelMin));
  return Math.round((doneCapped / targetTotal) * 100);
}

/**
 * Assigns a clear Company Board daily achievement level:
 *  - Level 4 · Target Complete: hit both Story & Reel daily minimums
 *  - Level 3 · Almost There:    >= 70% daily target progress
 *  - Level 2 · In Progress:     1% - 69% daily target progress
 *  - Level 1 · Not Started:     0% logged today
 */
export function computeDailyLevel(params: {
  storiesCount: number;
  storyMin: number;
  reelsCount: number;
  reelMin: number;
  status?: DailyStatus;
}): DailyLevelInfo {
  const storiesHit = params.storiesCount >= params.storyMin;
  const reelsHit = params.reelsCount >= params.reelMin;
  const pct = computeDailyWorkPercent(params);

  if ((storiesHit && reelsHit) || params.status === "complete") {
    return {
      level: 4,
      code: "target_complete",
      label: "Level 4 · Target Complete",
      shortLabel: "Target Complete",
      tone: "success",
    };
  }
  if (pct >= 70) {
    return {
      level: 3,
      code: "almost_there",
      label: "Level 3 · Almost There",
      shortLabel: "Almost There",
      tone: "accent",
    };
  }
  if (pct > 0 || params.storiesCount > 0 || params.reelsCount > 0) {
    return {
      level: 2,
      code: "in_progress",
      label: "Level 2 · In Progress",
      shortLabel: "In Progress",
      tone: "warning",
    };
  }
  return {
    level: 1,
    code: "not_started",
    label: "Level 1 · Not Started",
    shortLabel: "Not Started",
    tone: "danger",
  };
}

/**
 * Assigns a clear Monthly Transparency performance tier based on monthly target completion %:
 *  - Tier S · Champion:    >= 90% days met
 *  - Tier A · Consistent:  80% - 89.9% days met
 *  - Tier B · Growing:     60% - 79.9% days met
 *  - Tier C · Needs Focus: < 60% days met
 */
export function computeMonthlyLevel(params: {
  complianceRate: number | null;
  countableDays: number;
}): MonthlyLevelInfo {
  if (params.countableDays <= 0 || params.complianceRate === null) {
    return {
      level: 0,
      tier: "NA",
      label: "No Tracked Days",
      shortLabel: "New",
      tone: "incomplete",
    };
  }
  if (params.complianceRate >= 90) {
    return {
      level: 4,
      tier: "S",
      label: "Tier S · Champion",
      shortLabel: "Champion",
      tone: "success",
    };
  }
  if (params.complianceRate >= 80) {
    return {
      level: 3,
      tier: "A",
      label: "Tier A · Consistent",
      shortLabel: "Consistent",
      tone: "accent",
    };
  }
  if (params.complianceRate >= 60) {
    return {
      level: 2,
      tier: "B",
      label: "Tier B · Growing",
      shortLabel: "Growing",
      tone: "warning",
    };
  }
  return {
    level: 1,
    tier: "C",
    label: "Tier C · Needs Focus",
    shortLabel: "Needs Focus",
    tone: "danger",
  };
}
