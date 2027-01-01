import jsPDF from "jspdf";
import autoTable, { type CellHookData } from "jspdf-autotable";
import { emitToast } from "@/components/ui/ToastProvider";

type RGB = [number, number, number];

/**
 * ClubX Tracker Dark-Theme PDF Palette
 * Mirrors our primary dark UI (#07070B canvas, #0F0F15 surfaces, #8B5CF6 purple,
 * restrained Instagram gradient accent, and readable dark-tinted status cells).
 */
const DARK = {
  bg: [7, 7, 11] as RGB,
  surface: [15, 15, 21] as RGB,
  surface2: [22, 22, 31] as RGB,
  surfaceAlt: [12, 12, 18] as RGB,
  border: [38, 38, 56] as RGB,
  borderSubtle: [28, 28, 42] as RGB,
  text: [244, 244, 248] as RGB,
  muted: [163, 163, 181] as RGB,
  faint: [124, 124, 148] as RGB,
  primary: [139, 92, 246] as RGB,
  primaryStrong: [124, 58, 237] as RGB,
  primaryLight: [167, 139, 250] as RGB,
  igMid: [192, 38, 211] as RGB,
  igEnd: [249, 115, 22] as RGB,
  reels: [139, 92, 246] as RGB,
  carousels: [232, 121, 249] as RGB,
  posts: [251, 146, 60] as RGB,
  success: [52, 211, 153] as RGB,
  successBg: [15, 44, 36] as RGB,
  warning: [251, 191, 36] as RGB,
  warningBg: [48, 36, 15] as RGB,
  danger: [248, 113, 113] as RGB,
  dangerBg: [52, 20, 26] as RGB,
  incomplete: [163, 163, 181] as RGB,
  incompleteBg: [28, 28, 40] as RGB,
};

export interface ExecutivePdfPayload {
  generatedAt: string;
  todayKey: string;
  timezone: string;
  cycle: {
    label: string;
    startDateKey: string;
    endDateKey: string;
  };
  page: {
    id: string;
    cityName: string;
    username: string | null;
    ownerLabel: string;
    accountType: string | null;
    followers: number | null;
    storyMin: number;
    reelMin: number;
    firstPostDate: string | null;
  };
  cycleSummary: {
    totalItems: number;
    reelsCount: number;
    carouselsCount: number;
    postsCount: number;
    views: number;
    reelViews: number;
    carouselViews: number;
    postViews: number;
    reach: number;
    likes: number;
    comments: number;
    shares: number;
    saved: number;
    totalEng: number;
    engRatePct: number;
    avgPerItem: number;
    avgPerReel: number;
    storiesCycle: number;
    cycleWorkPct: number;
    trackedDays: number;
    daysComplete?: number;
    daysPartial?: number;
    daysMissed?: number;
  };
  allTimeSummary: {
    totalItems: number;
    reelsCount: number;
    carouselsCount: number;
    postsCount: number;
    views: number;
    reelViews: number;
    carouselViews: number;
    postViews: number;
    reach: number;
    likes: number;
    comments: number;
    shares: number;
    saved: number;
    totalEng: number;
    engRatePct: number;
    avgPerItem: number;
    avgPerReel: number;
  };
  topCyclePosts: Array<{
    id: string;
    dateKey: string;
    kind: "reel" | "carousel" | "post";
    views: number;
    reach: number;
    likes: number;
    comments: number;
    shares: number;
    saved: number;
    permalink: string | null;
  }>;
  topAllTimePosts: Array<{
    id: string;
    dateKey: string;
    kind: "reel" | "carousel" | "post";
    views: number;
    reach: number;
    likes: number;
    comments: number;
    shares: number;
    saved: number;
    permalink: string | null;
  }>;
  last7Days: Array<{
    dateKey: string;
    isToday: boolean;
    storiesCount: number;
    storyMin: number;
    reelsCount: number;
    reelMin: number;
    carouselsCount?: number;
    postsCount?: number;
    status: string;
    workPct: number;
  }>;
  cycleDayRows?: Array<{
    dateKey: string;
    isToday: boolean;
    storiesCount: number;
    storyMin: number;
    reelsCount: number;
    reelMin: number;
    carouselsCount?: number;
    postsCount?: number;
    status: string;
    workPct: number;
  }>;
}

export interface DailyFleetPdfInput {
  dateKey: string;
  timezone: string;
  cutoffLabel: string;
  cycleLabel: string;
  summary: {
    totalPages: number;
    complete: number;
    partial: number;
    missed: number;
    storiesPosted: number;
    storiesTarget: number;
    reelsPosted: number;
    reelsTarget: number;
  };
  rows: Array<{
    cityName: string;
    username: string | null;
    ownerLabel: string;
    storiesCount: number;
    storyMin: number;
    reelsCount: number;
    reelMin: number;
    carouselsCount?: number;
    singlePostsCount?: number;
    workPct: number | null;
    status: string;
    cycleViews: number | null;
  }>;
}

export interface WeeklyFleetPdfInput {
  startDateKey: string;
  endDateKey: string;
  cycleLabel: string;
  last7Dates: string[];
  fleetWorkPct: number | null;
  totalStories: number;
  totalReels: number;
  totalPosts: number;
  monthlyViews: number | null;
  rows: Array<{
    cityName: string;
    username: string | null;
    ownerLabel: string;
    days: Array<{
      date: string;
      storiesCount: number;
      reelsCount: number;
      postsCount: number;
      workPct: number | null;
      status: string;
    }>;
    weeklyWorkPct: number | null;
    totalStories: number;
    totalReels: number;
    monthlyViews: number | null;
  }>;
}

export interface MonthlyFleetPdfInput {
  cycleLabel: string;
  startDateKey: string;
  endDateKey: string;
  summary: {
    totalPages: number;
    totalViews: number | null;
    reelOnlyViews: number;
    carouselViews: number;
    singlePostViews: number;
    totalPublished: number;
    reelsUploaded: number;
    carouselsUploaded: number;
    singlePostsUploaded: number;
    avgViewsPerItem: number | null;
    followersEnd: number | null;
    followersGained: number | null;
    storiesShared: number;
    fleetWorkPct: number | null;
  };
  rows: Array<{
    cityName: string;
    username: string | null;
    ownerLabel: string;
    tierLabel: string;
    reelsUploaded: number;
    carouselsUploaded: number;
    singlePostsUploaded: number;
    reelOnlyViews: number | null;
    feedPostViews: number;
    totalViews: number | null;
    avgViewsPerItem: number | null;
    followersEnd: number | null;
    followersGained: number | null;
    storiesShared: number;
    workRatePct: number | null;
  }>;
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function fmtCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return String(Math.round(n));
}

function kindLabel(k: "reel" | "carousel" | "post"): string {
  if (k === "reel") return "Reel";
  if (k === "carousel") return "Carousel";
  return "Photo";
}

function cleanUrl(url: string | null): string {
  if (!url) return "—";
  return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
}

/**
 * Truncates text cleanly to fit strictly within `maxWidthMm` at the current font size,
 * guaranteeing zero overflow or horizontal collisions inside KPI cards & headers.
 */
function fitText(doc: jsPDF, text: string, maxWidthMm: number): string {
  if (!text) return "";
  if (doc.getTextWidth(text) <= maxWidthMm) return text;
  let trimmed = text;
  while (trimmed.length > 1 && doc.getTextWidth(`${trimmed}…`) > maxWidthMm) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}…`;
}

function paintDarkCanvas(doc: jsPDF) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setFillColor(...DARK.bg);
  doc.rect(0, 0, w, h, "F");
}

function drawIgAccentBar(doc: jsPDF, x: number, y: number, w: number, h: number) {
  const w1 = w * 0.4;
  const w2 = w * 0.35;
  const w3 = w - w1 - w2;
  doc.setFillColor(...DARK.primaryStrong);
  doc.rect(x, y, w1, h, "F");
  doc.setFillColor(...DARK.igMid);
  doc.rect(x + w1, y, w2, h, "F");
  doc.setFillColor(...DARK.igEnd);
  doc.rect(x + w1 + w2, y, w3, h, "F");
}

function drawDarkHeader(
  doc: jsPDF,
  params: {
    title: string;
    subtitle: string;
    metaLine: string;
    logoDataUrl: string | null;
    margin: number;
    compact?: boolean;
  }
) {
  const pageW = doc.internal.pageSize.getWidth();
  const headerH = params.compact ? 18 : 34;

  // Header surface
  doc.setFillColor(...DARK.surface);
  doc.rect(0, 0, pageW, headerH, "F");

  // Restrained Instagram tri-stop hairline across the top
  drawIgAccentBar(doc, 0, 0, pageW, 1.4);

  // Crisp subtle bottom divider
  doc.setDrawColor(...DARK.border);
  doc.setLineWidth(0.3);
  doc.line(0, headerH, pageW, headerH);

  let textX = params.margin;
  if (params.logoDataUrl && !params.compact) {
    try {
      doc.addImage(params.logoDataUrl, "PNG", params.margin, 8, 17, 17);
      textX = params.margin + 21;
    } catch {
      // continue cleanly without logo
    }
  } else if (params.logoDataUrl && params.compact) {
    try {
      doc.addImage(params.logoDataUrl, "PNG", params.margin, 4.5, 9.5, 9.5);
      textX = params.margin + 12.5;
    } catch {
      // continue
    }
  }

  const maxTextW = pageW - textX - params.margin;

  if (params.compact) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...DARK.text);
    doc.text(fitText(doc, params.title, maxTextW), textX, 11.5);
    return headerH;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...DARK.text);
  doc.text(fitText(doc, params.title, maxTextW), textX, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(...DARK.muted);
  doc.text(fitText(doc, params.subtitle, maxTextW), textX, 20.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...DARK.primaryLight);
  doc.text(fitText(doc, params.metaLine, maxTextW), textX, 27);

  return headerH;
}

function drawDarkKpiCards(
  doc: jsPDF,
  cards: Array<{
    label: string;
    value: string;
    sub: string;
    accent: RGB;
  }>,
  startY: number,
  margin: number
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const gap = 3.5;
  const usableW = pageW - margin * 2;
  const cardW = (usableW - gap * (cards.length - 1)) / cards.length;
  const cardH = 23;

  cards.forEach((c, idx) => {
    const x = margin + idx * (cardW + gap);
    doc.setFillColor(...DARK.surface);
    doc.setDrawColor(...DARK.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, startY, cardW, cardH, 2.5, 2.5, "FD");

    // 1.2mm colored top accent strip inset slightly so corners stay clean
    doc.setFillColor(...c.accent);
    doc.rect(x + 0.5, startY + 0.2, cardW - 1, 1.1, "F");

    const innerW = cardW - 6;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(...DARK.faint);
    doc.text(fitText(doc, c.label.toUpperCase(), innerW), x + 3, startY + 6.4);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(13.5);
    doc.setTextColor(...DARK.text);
    doc.text(fitText(doc, c.value, innerW), x + 3, startY + 14);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...DARK.muted);
    doc.text(fitText(doc, c.sub, innerW), x + 3, startY + 19.6);
  });

  return startY + cardH;
}

function drawSectionHeading(
  doc: jsPDF,
  title: string,
  y: number,
  margin: number,
  accent: RGB = DARK.primary
) {
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFillColor(...accent);
  doc.roundedRect(margin, y - 3.3, 1.6, 4.2, 0.5, 0.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...DARK.text);
  doc.text(fitText(doc, title, pageW - margin * 2 - 4), margin + 3.6, y);
}

function styleStatusCell(data: CellHookData, rawStatus: string) {
  const s = rawStatus.trim().toUpperCase();
  if (s === "COMPLETE" || s === "MET") {
    data.cell.styles.fillColor = DARK.successBg;
    data.cell.styles.textColor = DARK.success;
    data.cell.styles.fontStyle = "bold";
  } else if (s === "PARTIAL") {
    data.cell.styles.fillColor = DARK.warningBg;
    data.cell.styles.textColor = DARK.warning;
    data.cell.styles.fontStyle = "bold";
  } else if (s === "MISSED") {
    data.cell.styles.fillColor = DARK.dangerBg;
    data.cell.styles.textColor = DARK.danger;
    data.cell.styles.fontStyle = "bold";
  } else if (s === "INCOMPLETE" || s === "PENDING") {
    data.cell.styles.fillColor = DARK.incompleteBg;
    data.cell.styles.textColor = DARK.incomplete;
    data.cell.styles.fontStyle = "bold";
  }
}

function drawFootersAllPages(doc: jsPDF, margin: number, leftNote: string) {
  const count = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= count; i++) {
    doc.setPage(i);
    doc.setDrawColor(...DARK.borderSubtle);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 11.5, pageW - margin, pageH - 11.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...DARK.faint);
    doc.text(fitText(doc, leftNote, pageW - margin * 2 - 26), margin, pageH - 6.8);

    const pageStr = `Page ${i} of ${count}`;
    doc.setTextColor(...DARK.muted);
    doc.text(pageStr, pageW - margin - doc.getTextWidth(pageStr), pageH - 6.8);
  }
}

async function fetchLogoDataUrl(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch("/logo.png");
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  return (
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? fallback
  );
}

/**
 * Pure Dark-Theme City Executive PDF builder (works in both Browser & Node/tsx QA scripts).
 */
export function buildCityExecutivePdfDoc(
  data: ExecutivePdfPayload,
  logoDataUrl: string | null,
  options?: { includeFullCycleLog?: boolean }
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 12;
  const pageH = doc.internal.pageSize.getHeight();
  const paintedPages = new Set<number>([1]);

  // ─── PAGE 1: DARK CANVAS + HEADER + KPIs + ALL-FORMAT + TOP 5 VIRAL ───
  paintDarkCanvas(doc);

  const subtitleParts = [
    data.page.username ? `@${data.page.username}` : null,
    data.page.ownerLabel ? `Handler: ${data.page.ownerLabel}` : null,
    `Cycle: ${data.cycle.label}`,
    `Generated ${data.todayKey} (${data.timezone})`,
  ].filter(Boolean);

  drawDarkHeader(doc, {
    title: `ClubX ${data.page.cityName} — Executive Performance Report`,
    subtitle: subtitleParts.join("  •  "),
    metaLine: `Daily Target: ${data.page.storyMin} Stories + ${data.page.reelMin} Reels (10:30 PM IST cutoff)  •  All-Format Views (Reels + Carousels + Photo Posts)`,
    logoDataUrl,
    margin,
  });

  const afterKpisY = drawDarkKpiCards(
    doc,
    [
      {
        label: `${data.cycle.label} Views`,
        value: fmt(data.cycleSummary.views),
        sub: `${fmt(data.cycleSummary.avgPerItem)} avg / item`,
        accent: DARK.primary,
      },
      {
        label: "Live Followers",
        value: fmt(data.page.followers),
        sub: data.page.firstPostDate
          ? `Tracked since ${data.page.firstPostDate}`
          : "Live Meta Graph API",
        accent: DARK.carousels,
      },
      {
        label: "Content Published",
        value: `${fmt(data.cycleSummary.totalItems)} items`,
        sub: `${data.cycleSummary.reelsCount}R · ${data.cycleSummary.carouselsCount}C · ${data.cycleSummary.postsCount}P`,
        accent: DARK.posts,
      },
      {
        label: "Execution & Eng.",
        value: `${data.cycleSummary.cycleWorkPct}%`,
        sub: `${data.cycleSummary.engRatePct}% eng · ${fmt(data.cycleSummary.storiesCycle)} stories`,
        accent: DARK.success,
      },
    ],
    40,
    margin
  );

  // Table 1: All-Format Breakdown (Usable width = 186mm -> 62 + 62 + 62)
  const t1HeadingY = afterKpisY + 9;
  drawSectionHeading(
    doc,
    `All-Format Performance Breakdown (${data.cycle.label} vs. All-Time)`,
    t1HeadingY,
    margin,
    DARK.primary
  );

  const ensureContinuationCanvas = (compactTitle: string) => (hook: { pageNumber: number }) => {
    if (!paintedPages.has(hook.pageNumber)) {
      paintedPages.add(hook.pageNumber);
      paintDarkCanvas(doc);
      drawDarkHeader(doc, {
        title: compactTitle,
        subtitle: "",
        metaLine: "",
        logoDataUrl,
        margin,
        compact: true,
      });
    }
  };

  autoTable(doc, {
    startY: t1HeadingY + 3.5,
    margin: { top: 24, bottom: 16, left: margin, right: margin },
    tableWidth: 186,
    theme: "grid",
    willDrawPage: ensureContinuationCanvas(
      `ClubX ${data.page.cityName} — Performance Report (${data.cycle.label})`
    ),
    headStyles: {
      fillColor: DARK.surface2,
      textColor: DARK.text,
      fontSize: 8.2,
      fontStyle: "bold",
      lineColor: DARK.border,
      lineWidth: 0.25,
      cellPadding: 2.6,
    },
    bodyStyles: {
      fillColor: DARK.surface,
      textColor: DARK.text,
      fontSize: 8,
      lineColor: DARK.borderSubtle,
      lineWidth: 0.2,
      cellPadding: 2.5,
    },
    alternateRowStyles: {
      fillColor: DARK.surfaceAlt,
    },
    columnStyles: {
      0: { cellWidth: 60, fontStyle: "bold", textColor: DARK.muted },
      1: { cellWidth: 63 },
      2: { cellWidth: 63 },
    },
    head: [["Metric", `${data.cycle.label} (Selected Cycle)`, "All-Time Tracked"]],
    body: [
      [
        "Total Views (All Formats)",
        fmt(data.cycleSummary.views),
        fmt(data.allTimeSummary.views),
      ],
      [
        "Reels Views & Count",
        `${fmt(data.cycleSummary.reelViews)}  (${data.cycleSummary.reelsCount} reels · ${fmt(data.cycleSummary.avgPerReel)}/r)`,
        `${fmt(data.allTimeSummary.reelViews)}  (${data.allTimeSummary.reelsCount} reels · ${fmt(data.allTimeSummary.avgPerReel)}/r)`,
      ],
      [
        "Carousels Views & Count",
        `${fmt(data.cycleSummary.carouselViews)}  (${data.cycleSummary.carouselsCount} carousels)`,
        `${fmt(data.allTimeSummary.carouselViews)}  (${data.allTimeSummary.carouselsCount} carousels)`,
      ],
      [
        "Photo Posts Views & Count",
        `${fmt(data.cycleSummary.postViews)}  (${data.cycleSummary.postsCount} posts)`,
        `${fmt(data.allTimeSummary.postViews)}  (${data.allTimeSummary.postsCount} posts)`,
      ],
      [
        "Total Unique Reach",
        fmt(data.cycleSummary.reach),
        fmt(data.allTimeSummary.reach),
      ],
      [
        "Likes / Cmt / Shares / Saves",
        `${fmt(data.cycleSummary.likes)} / ${fmt(data.cycleSummary.comments)} / ${fmt(data.cycleSummary.shares)} / ${fmt(data.cycleSummary.saved)}`,
        `${fmt(data.allTimeSummary.likes)} / ${fmt(data.allTimeSummary.comments)} / ${fmt(data.allTimeSummary.shares)} / ${fmt(data.allTimeSummary.saved)}`,
      ],
      [
        "Engagement Rate (Eng / Reach)",
        `${data.cycleSummary.engRatePct}%`,
        `${data.allTimeSummary.engRatePct}%`,
      ],
    ],
    didParseCell: (cellData) => {
      if (cellData.section === "body" && cellData.row.index === 0 && cellData.column.index > 0) {
        cellData.cell.styles.fontStyle = "bold";
        cellData.cell.styles.textColor = DARK.primaryLight;
      }
      if (cellData.section === "body" && cellData.row.index === 1 && cellData.column.index === 0) {
        cellData.cell.styles.textColor = DARK.reels;
      }
      if (cellData.section === "body" && cellData.row.index === 2 && cellData.column.index === 0) {
        cellData.cell.styles.textColor = DARK.carousels;
      }
      if (cellData.section === "body" && cellData.row.index === 3 && cellData.column.index === 0) {
        cellData.cell.styles.textColor = DARK.posts;
      }
    },
  });

  // Table 2: Top 5 Viral Posts with clickable live Instagram URLs (Usable = 186mm)
  // Guard against colliding with bottom of page 1
  let t2HeadingY = getLastTableY(doc, 145) + 10;
  if (t2HeadingY > pageH - 65) {
    doc.addPage();
    const pNum = doc.getNumberOfPages();
    paintedPages.add(pNum);
    paintDarkCanvas(doc);
    drawDarkHeader(doc, {
      title: `ClubX ${data.page.cityName} — Top Viral Content (${data.cycle.label})`,
      subtitle: "",
      metaLine: "",
      logoDataUrl,
      margin,
      compact: true,
    });
    t2HeadingY = 26;
  }

  const showingCyclePosts = data.topCyclePosts.length > 0;
  const topPosts = showingCyclePosts ? data.topCyclePosts : data.topAllTimePosts;

  drawSectionHeading(
    doc,
    showingCyclePosts
      ? `Top ${topPosts.length} Viral Content — ${data.cycle.label} (Clickable Live URLs)`
      : `Top ${topPosts.length} Viral Content — All-Time (Clickable Live URLs)`,
    t2HeadingY,
    margin,
    DARK.posts
  );

  // Column widths exact sum: 10 + 22 + 18 + 20 + 20 + 16 + 16 + 64 = 186mm
  autoTable(doc, {
    startY: t2HeadingY + 3.5,
    margin: { top: 24, bottom: 16, left: margin, right: margin },
    tableWidth: 186,
    theme: "grid",
    willDrawPage: ensureContinuationCanvas(
      `ClubX ${data.page.cityName} — Top Viral Content (${data.cycle.label})`
    ),
    headStyles: {
      fillColor: DARK.surface2,
      textColor: DARK.text,
      fontSize: 7.6,
      fontStyle: "bold",
      lineColor: DARK.border,
      lineWidth: 0.25,
      cellPadding: 2.3,
    },
    bodyStyles: {
      fillColor: DARK.surface,
      textColor: DARK.text,
      fontSize: 7.4,
      lineColor: DARK.borderSubtle,
      lineWidth: 0.2,
      cellPadding: 2.2,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: DARK.surfaceAlt,
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 22 },
      2: { cellWidth: 18, halign: "center" },
      3: { cellWidth: 20, halign: "right", fontStyle: "bold" },
      4: { cellWidth: 20, halign: "right", textColor: DARK.muted },
      5: { cellWidth: 16, halign: "right" },
      6: { cellWidth: 16, halign: "right" },
      7: { cellWidth: 64, textColor: DARK.primaryLight, fontSize: 7 },
    },
    head: [["#", "Date", "Format", "Views", "Reach", "Likes", "Shares", "Live Instagram URL"]],
    body:
      topPosts.length > 0
        ? topPosts.map((p, i) => [
            `#${i + 1}`,
            p.dateKey,
            kindLabel(p.kind),
            fmt(p.views),
            fmt(p.reach),
            fmt(p.likes),
            fmt(p.shares),
            cleanUrl(p.permalink),
          ])
        : [["—", "—", "—", "0", "0", "0", "0", "No posts in this period"]],
    didParseCell: (cellData) => {
      if (cellData.section === "body" && cellData.column.index === 0) {
        if (cellData.row.index === 0) cellData.cell.styles.textColor = DARK.warning;
        else if (cellData.row.index === 2) cellData.cell.styles.textColor = DARK.primaryLight;
      }
      if (cellData.section === "body" && cellData.column.index === 2) {
        const val = String(cellData.cell.raw ?? "");
        if (val === "Reel") cellData.cell.styles.textColor = DARK.reels;
        else if (val === "Carousel") cellData.cell.styles.textColor = DARK.carousels;
        else if (val === "Photo") cellData.cell.styles.textColor = DARK.posts;
      }
    },
    didDrawCell: (cellData) => {
      if (cellData.section === "body" && cellData.column.index === 7) {
        const post = topPosts[cellData.row.index];
        if (post?.permalink) {
          doc.link(
            cellData.cell.x,
            cellData.cell.y,
            cellData.cell.width,
            cellData.cell.height,
            { url: post.permalink }
          );
        }
      }
    },
  });

  // ─── PAGE 2+: EXECUTION AUDIT LOG (FULL MONTH OR LAST 7 DAYS) ───
  doc.addPage();
  const auditPageNum = doc.getNumberOfPages();
  paintedPages.add(auditPageNum);
  paintDarkCanvas(doc);

  const useFullCycle =
    Boolean(options?.includeFullCycleLog) &&
    Array.isArray(data.cycleDayRows) &&
    data.cycleDayRows.length > 0;
  const auditRows = useFullCycle ? data.cycleDayRows! : data.last7Days;
  const auditTitle = useFullCycle
    ? `ClubX ${data.page.cityName} — ${data.cycle.label} Daily Execution Log`
    : `ClubX ${data.page.cityName} — 7-Day Execution Log & Accountability`;

  drawDarkHeader(doc, {
    title: auditTitle,
    subtitle: "",
    metaLine: "",
    logoDataUrl,
    margin,
    compact: true,
  });

  drawSectionHeading(
    doc,
    useFullCycle
      ? `${data.cycle.label} Full Daily Deliverable Audit (${auditRows.length} tracked days · 10:30 PM IST cutoff)`
      : `Last 7 Days Deliverable Audit (10:30 PM IST hard cutoff)`,
    26.5,
    margin,
    DARK.success
  );

  // Column widths sum = 186mm: 36 + 26 + 24 + 28 + 26 + 24 + 22 = 186mm
  autoTable(doc, {
    startY: 30,
    margin: { top: 24, bottom: 16, left: margin, right: margin },
    tableWidth: 186,
    theme: "grid",
    willDrawPage: ensureContinuationCanvas(auditTitle),
    headStyles: {
      fillColor: DARK.surface2,
      textColor: DARK.text,
      fontSize: 7.8,
      fontStyle: "bold",
      lineColor: DARK.border,
      lineWidth: 0.25,
      cellPadding: 2.3,
    },
    bodyStyles: {
      fillColor: DARK.surface,
      textColor: DARK.text,
      fontSize: 7.7,
      lineColor: DARK.borderSubtle,
      lineWidth: 0.2,
      cellPadding: 2.2,
    },
    alternateRowStyles: {
      fillColor: DARK.surfaceAlt,
    },
    columnStyles: {
      0: { cellWidth: 36, fontStyle: "bold" },
      1: { cellWidth: 26, halign: "center" },
      2: { cellWidth: 24, halign: "center" },
      3: { cellWidth: 28, halign: "center", textColor: DARK.carousels },
      4: { cellWidth: 24, halign: "right", fontStyle: "bold" },
      5: { cellWidth: 26, halign: "center" },
      6: { cellWidth: 22, halign: "right", textColor: DARK.muted },
    },
    head: [
      ["Date", "Stories", "Reels", "Feed Posts", "Exec %", "Status", "Shortfall"],
    ],
    body: auditRows.map((d) => {
      const feedParts: string[] = [];
      if ((d.carouselsCount ?? 0) > 0) feedParts.push(`${d.carouselsCount}C`);
      if ((d.postsCount ?? 0) > 0) feedParts.push(`${d.postsCount}P`);
      const sShort = Math.max(0, d.storyMin - d.storiesCount);
      const rShort = Math.max(0, d.reelMin - d.reelsCount);
      const shortParts: string[] = [];
      if (sShort > 0) shortParts.push(`-${sShort}S`);
      if (rShort > 0) shortParts.push(`-${rShort}R`);
      return [
        d.isToday ? `${d.dateKey} (Today)` : d.dateKey,
        `${d.storiesCount} / ${d.storyMin}`,
        `${d.reelsCount} / ${d.reelMin}`,
        feedParts.length > 0 ? feedParts.join(" · ") : "—",
        `${d.workPct}%`,
        d.status.toUpperCase(),
        shortParts.length > 0 ? shortParts.join(" ") : "Met",
      ];
    }),
    didParseCell: (cellData) => {
      if (cellData.section === "body" && cellData.column.index === 5) {
        styleStatusCell(cellData, String(cellData.cell.raw ?? ""));
      }
      if (cellData.section === "body" && cellData.column.index === 6) {
        const v = String(cellData.cell.raw ?? "");
        if (v === "Met") cellData.cell.styles.textColor = DARK.success;
        else cellData.cell.styles.textColor = DARK.danger;
      }
    },
  });

  drawFootersAllPages(
    doc,
    margin,
    `ClubX Tracker  •  ${data.page.cityName} (${data.cycle.label})  •  Live Meta Graph API Data`
  );

  return doc;
}

export async function exportCityExecutivePdf(
  pageId: string,
  options?: { year?: number; month?: number; includeFullCycleLog?: boolean }
): Promise<boolean> {
  const params = new URLSearchParams({ pageId });
  if (options?.year) params.set("year", String(options.year));
  if (options?.month) params.set("month", String(options.month));

  try {
    const [res, logoDataUrl] = await Promise.all([
      fetch(`/api/reports/city-executive?${params.toString()}`, {
        cache: "no-store",
      }),
      fetchLogoDataUrl(),
    ]);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || "Could not load executive report data");
    }

    const data = (await res.json()) as ExecutivePdfPayload;
    const doc = buildCityExecutivePdfDoc(data, logoDataUrl, {
      includeFullCycleLog: options?.includeFullCycleLog,
    });

    const safeCity = data.page.cityName.replace(/[^a-zA-Z0-9]+/g, "-");
    const safeCycle = data.cycle.label.replace(/[^a-zA-Z0-9]+/g, "-");
    doc.save(`ClubX-${safeCity}-Executive-Report-${safeCycle}.pdf`);
    emitToast(
      `Downloaded ClubX ${data.page.cityName} Dark Executive PDF (${data.cycle.label})`,
      "success"
    );
    return true;
  } catch (err) {
    emitToast(
      err instanceof Error ? err.message : "Failed to generate PDF report",
      "error"
    );
    return false;
  }
}

/**
 * Dark-Theme Daily Fleet Compliance PDF (Portrait A4) — triggered from Daily Tracker.
 */
export async function exportDailyFleetPdf(
  input: DailyFleetPdfInput
): Promise<boolean> {
  try {
    const logoDataUrl = await fetchLogoDataUrl();
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const margin = 12;
    const paintedPages = new Set<number>([1]);

    paintDarkCanvas(doc);
    drawDarkHeader(doc, {
      title: `ClubX Daily Compliance Report — ${input.dateKey}`,
      subtitle: `${input.summary.totalPages} Active Pages  •  Cutoff: ${input.cutoffLabel} (${input.timezone})  •  Cycle: ${input.cycleLabel}`,
      metaLine: "Live Stories, Reels, Carousels & Photo Posts Tracking — ClubX Dark Executive Edition",
      logoDataUrl,
      margin,
    });

    const storiesPct =
      input.summary.storiesTarget > 0
        ? Math.round(
            (input.summary.storiesPosted / input.summary.storiesTarget) * 100
          )
        : 0;
    const reelsPct =
      input.summary.reelsTarget > 0
        ? Math.round((input.summary.reelsPosted / input.summary.reelsTarget) * 100)
        : 0;

    const afterKpisY = drawDarkKpiCards(
      doc,
      [
        {
          label: "Target Met",
          value: `${input.summary.complete} / ${input.summary.totalPages}`,
          sub: `${input.summary.partial} partial · ${input.summary.missed} missed`,
          accent: DARK.success,
        },
        {
          label: "Stories Today",
          value: `${fmt(input.summary.storiesPosted)} / ${fmt(input.summary.storiesTarget)}`,
          sub: `${storiesPct}% of fleet daily target`,
          accent: DARK.warning,
        },
        {
          label: "Reels Today",
          value: `${fmt(input.summary.reelsPosted)} / ${fmt(input.summary.reelsTarget)}`,
          sub: `${reelsPct}% of fleet daily target`,
          accent: DARK.primary,
        },
        {
          label: "Needs Action",
          value: String(input.summary.partial + input.summary.missed),
          sub: `Deadline ${input.cutoffLabel} IST`,
          accent:
            input.summary.missed > 0 ? DARK.danger : DARK.carousels,
        },
      ],
      40,
      margin
    );

    const headingY = afterKpisY + 9;
    drawSectionHeading(
      doc,
      `City-by-City Daily Compliance Grid (${input.rows.length} pages)`,
      headingY,
      margin,
      DARK.primary
    );

    // Exact sum: 42 + 22 + 20 + 22 + 18 + 24 + 18 + 20 = 186mm
    autoTable(doc, {
      startY: headingY + 3.5,
      margin: { top: 24, bottom: 16, left: margin, right: margin },
      tableWidth: 186,
      theme: "grid",
      willDrawPage: (hook) => {
        if (!paintedPages.has(hook.pageNumber)) {
          paintedPages.add(hook.pageNumber);
          paintDarkCanvas(doc);
          drawDarkHeader(doc, {
            title: `ClubX Daily Compliance Report — ${input.dateKey}`,
            subtitle: "",
            metaLine: "",
            logoDataUrl,
            margin,
            compact: true,
          });
        }
      },
      headStyles: {
        fillColor: DARK.surface2,
        textColor: DARK.text,
        fontSize: 7.6,
        fontStyle: "bold",
        lineColor: DARK.border,
        lineWidth: 0.25,
        cellPadding: 2.3,
      },
      bodyStyles: {
        fillColor: DARK.surface,
        textColor: DARK.text,
        fontSize: 7.5,
        lineColor: DARK.borderSubtle,
        lineWidth: 0.2,
        cellPadding: 2.2,
      },
      alternateRowStyles: {
        fillColor: DARK.surfaceAlt,
      },
      columnStyles: {
        0: { cellWidth: 42, fontStyle: "bold" },
        1: { cellWidth: 22, halign: "center" },
        2: { cellWidth: 20, halign: "center" },
        3: { cellWidth: 22, halign: "center", textColor: DARK.carousels },
        4: { cellWidth: 18, halign: "right", fontStyle: "bold" },
        5: { cellWidth: 24, halign: "center" },
        6: { cellWidth: 18, halign: "right", textColor: DARK.danger },
        7: { cellWidth: 20, halign: "right", textColor: DARK.primaryLight },
      },
      head: [
        [
          "City Page & Handler",
          "Stories",
          "Reels",
          "Feed Posts",
          "Work %",
          "Status",
          "Shortfall",
          `${input.cycleLabel} Views`,
        ],
      ],
      body: input.rows.map((r) => {
        const sShort = Math.max(0, r.storyMin - r.storiesCount);
        const rShort = Math.max(0, r.reelMin - r.reelsCount);
        const shortStr = [
          sShort > 0 ? `-${sShort}S` : null,
          rShort > 0 ? `-${rShort}R` : null,
        ]
          .filter(Boolean)
          .join(" ");
        const feedStr = [
          (r.carouselsCount ?? 0) > 0 ? `${r.carouselsCount}C` : null,
          (r.singlePostsCount ?? 0) > 0 ? `${r.singlePostsCount}P` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return [
          `${r.cityName}${r.ownerLabel ? `\n${r.ownerLabel}` : ""}`,
          `${r.storiesCount} / ${r.storyMin}`,
          `${r.reelsCount} / ${r.reelMin}`,
          feedStr || "—",
          r.workPct !== null ? `${r.workPct}%` : "—",
          r.status.toUpperCase(),
          shortStr || "Met",
          fmtCompact(r.cycleViews),
        ];
      }),
      didParseCell: (cellData) => {
        if (cellData.section === "body" && cellData.column.index === 5) {
          styleStatusCell(cellData, String(cellData.cell.raw ?? ""));
        }
        if (cellData.section === "body" && cellData.column.index === 6) {
          if (String(cellData.cell.raw ?? "") === "Met") {
            cellData.cell.styles.textColor = DARK.success;
          }
        }
      },
    });

    drawFootersAllPages(
      doc,
      margin,
      `ClubX Tracker  •  Daily Compliance Report (${input.dateKey})  •  Live Meta Graph API`
    );

    doc.save(`ClubX-Daily-Compliance-${input.dateKey}.pdf`);
    emitToast(`Downloaded Daily Compliance Dark PDF (${input.dateKey})`, "success");
    return true;
  } catch (err) {
    emitToast(
      err instanceof Error ? err.message : "Failed to generate Daily PDF",
      "error"
    );
    return false;
  }
}

/**
 * Dark-Theme Weekly Fleet Matrix PDF (Landscape A4) — triggered from Weekly Tracking.
 */
export async function exportWeeklyFleetPdf(
  input: WeeklyFleetPdfInput
): Promise<boolean> {
  try {
    const logoDataUrl = await fetchLogoDataUrl();
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const margin = 12;
    const paintedPages = new Set<number>([1]);

    paintDarkCanvas(doc);
    drawDarkHeader(doc, {
      title: `ClubX Weekly Tracking Matrix (${input.startDateKey} to ${input.endDateKey})`,
      subtitle: `${input.rows.length} Connected Pages  •  Fleet 7-Day Execution: ${input.fleetWorkPct !== null ? `${input.fleetWorkPct}%` : "—"}  •  Cycle: ${input.cycleLabel}`,
      metaLine: "Rolling 7-Day Stories, Reels & Feed Posts Execution Matrix — ClubX Dark Executive Edition",
      logoDataUrl,
      margin,
    });

    const afterKpisY = drawDarkKpiCards(
      doc,
      [
        {
          label: "Fleet 7-Day Execution",
          value: input.fleetWorkPct !== null ? `${input.fleetWorkPct}%` : "—",
          sub: `${input.rows.length} active city pages`,
          accent: DARK.primary,
        },
        {
          label: "7-Day Stories",
          value: fmt(input.totalStories),
          sub: "Verified via Meta Stories API",
          accent: DARK.warning,
        },
        {
          label: "7-Day Reels & Feed",
          value: `${fmt(input.totalReels)} Reels`,
          sub: `${fmt(input.totalPosts)} Carousels & Photo Posts`,
          accent: DARK.carousels,
        },
        {
          label: `${input.cycleLabel} Views`,
          value: fmtCompact(input.monthlyViews),
          sub: "All-format monthly views",
          accent: DARK.success,
        },
      ],
      39,
      margin
    );

    const headingY = afterKpisY + 8.5;
    drawSectionHeading(
      doc,
      `7-Day Fleet Matrix (${input.startDateKey} – ${input.endDateKey})`,
      headingY,
      margin,
      DARK.primary
    );

    // Usable width = 273mm: Page(44) + 7*25(175) + Exec%(20) + 7d Out(18) + Views(16) = 273mm
    const dayHeaders = input.last7Dates.map((d) => d.slice(5));
    const colStyles: Record<number, object> = {
      0: { cellWidth: 44, fontStyle: "bold" },
      8: { cellWidth: 20, halign: "right", fontStyle: "bold" },
      9: { cellWidth: 18, halign: "right", textColor: DARK.muted },
      10: { cellWidth: 16, halign: "right", textColor: DARK.primaryLight, fontStyle: "bold" },
    };
    for (let i = 1; i <= 7; i++) {
      colStyles[i] = { cellWidth: 25, halign: "center", fontSize: 6.9 };
    }

    autoTable(doc, {
      startY: headingY + 3.5,
      margin: { top: 23, bottom: 15, left: margin, right: margin },
      tableWidth: 273,
      theme: "grid",
      willDrawPage: (hook) => {
        if (!paintedPages.has(hook.pageNumber)) {
          paintedPages.add(hook.pageNumber);
          paintDarkCanvas(doc);
          drawDarkHeader(doc, {
            title: `ClubX Weekly Tracking Matrix (${input.startDateKey} to ${input.endDateKey})`,
            subtitle: "",
            metaLine: "",
            logoDataUrl,
            margin,
            compact: true,
          });
        }
      },
      headStyles: {
        fillColor: DARK.surface2,
        textColor: DARK.text,
        fontSize: 7.4,
        fontStyle: "bold",
        lineColor: DARK.border,
        lineWidth: 0.25,
        cellPadding: 2.2,
      },
      bodyStyles: {
        fillColor: DARK.surface,
        textColor: DARK.text,
        fontSize: 7.3,
        lineColor: DARK.borderSubtle,
        lineWidth: 0.2,
        cellPadding: 2,
      },
      alternateRowStyles: {
        fillColor: DARK.surfaceAlt,
      },
      columnStyles: colStyles,
      head: [
        ["City Page", ...dayHeaders, "Weekly %", "7d S/R", `${input.cycleLabel} Views`],
      ],
      body: input.rows.map((r) => [
        `${r.cityName}${r.ownerLabel ? `\n${r.ownerLabel}` : ""}`,
        ...input.last7Dates.map((dk) => {
          const d = r.days.find((x) => x.date === dk);
          if (!d) return "—";
          const pct = d.workPct !== null ? `${d.workPct}%` : "—";
          return `${pct}\n${d.storiesCount}S · ${d.reelsCount}R${d.postsCount > 0 ? ` · +${d.postsCount}` : ""}`;
        }),
        r.weeklyWorkPct !== null ? `${r.weeklyWorkPct}%` : "—",
        `${r.totalStories}S / ${r.totalReels}R`,
        fmtCompact(r.monthlyViews),
      ]),
      didParseCell: (cellData) => {
        if (
          cellData.section === "body" &&
          cellData.column.index >= 1 &&
          cellData.column.index <= 7
        ) {
          const rowItem = input.rows[cellData.row.index];
          const dk = input.last7Dates[cellData.column.index - 1];
          const day = rowItem?.days.find((x) => x.date === dk);
          if (day) {
            styleStatusCell(cellData, day.status);
          }
        }
      },
    });

    drawFootersAllPages(
      doc,
      margin,
      `ClubX Tracker  •  Weekly Fleet Matrix (${input.startDateKey} to ${input.endDateKey})  •  Live Meta Graph API`
    );

    doc.save(`ClubX-Weekly-Matrix-${input.startDateKey}-to-${input.endDateKey}.pdf`);
    emitToast("Downloaded Weekly Fleet Matrix Dark PDF", "success");
    return true;
  } catch (err) {
    emitToast(
      err instanceof Error ? err.message : "Failed to generate Weekly PDF",
      "error"
    );
    return false;
  }
}

/**
 * Dark-Theme Monthly Fleet All-Format Views PDF (Landscape A4) — triggered from Monthly Views.
 */
export async function exportMonthlyFleetPdf(
  input: MonthlyFleetPdfInput
): Promise<boolean> {
  try {
    const logoDataUrl = await fetchLogoDataUrl();
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const margin = 12;
    const paintedPages = new Set<number>([1]);

    paintDarkCanvas(doc);
    drawDarkHeader(doc, {
      title: `ClubX Monthly Views & Growth Report — ${input.cycleLabel}`,
      subtitle: `Cycle: ${input.startDateKey} to ${input.endDateKey}  •  ${input.summary.totalPages} Active Pages  •  All-Format Analytics`,
      metaLine: `Reels: ${fmt(input.summary.reelOnlyViews)}  •  Carousels: ${fmt(input.summary.carouselViews)}  •  Photo Posts: ${fmt(input.summary.singlePostViews)}`,
      logoDataUrl,
      margin,
    });

    const afterKpisY = drawDarkKpiCards(
      doc,
      [
        {
          label: `${input.cycleLabel} Views (All)`,
          value: fmt(input.summary.totalViews),
          sub: `${fmt(input.summary.avgViewsPerItem)} avg / item`,
          accent: DARK.primary,
        },
        {
          label: "Content Published",
          value: `${fmt(input.summary.totalPublished)} items`,
          sub: `${input.summary.reelsUploaded}R · ${input.summary.carouselsUploaded}C · ${input.summary.singlePostsUploaded}P`,
          accent: DARK.carousels,
        },
        {
          label: "Live Followers",
          value: fmt(input.summary.followersEnd),
          sub:
            input.summary.followersGained !== null
              ? `${input.summary.followersGained >= 0 ? "+" : ""}${fmt(input.summary.followersGained)} net in ${input.cycleLabel}`
              : "Live across fleet",
          accent: DARK.posts,
        },
        {
          label: "Fleet Execution",
          value:
            input.summary.fleetWorkPct !== null
              ? `${input.summary.fleetWorkPct}%`
              : "—",
          sub: `${fmt(input.summary.storiesShared)} Stories shared`,
          accent: DARK.success,
        },
      ],
      39,
      margin
    );

    const headingY = afterKpisY + 8.5;
    drawSectionHeading(
      doc,
      `All-Format Monthly Breakdown by Page (${input.rows.length} pages)`,
      headingY,
      margin,
      DARK.primary
    );

    // Exact sum = 273mm: 46 + 24 + 28 + 28 + 30 + 28 + 24 + 24 + 20 + 21 = 273mm
    autoTable(doc, {
      startY: headingY + 3.5,
      margin: { top: 23, bottom: 15, left: margin, right: margin },
      tableWidth: 273,
      theme: "grid",
      willDrawPage: (hook) => {
        if (!paintedPages.has(hook.pageNumber)) {
          paintedPages.add(hook.pageNumber);
          paintDarkCanvas(doc);
          drawDarkHeader(doc, {
            title: `ClubX Monthly Views & Growth Report — ${input.cycleLabel}`,
            subtitle: "",
            metaLine: "",
            logoDataUrl,
            margin,
            compact: true,
          });
        }
      },
      headStyles: {
        fillColor: DARK.surface2,
        textColor: DARK.text,
        fontSize: 7.4,
        fontStyle: "bold",
        lineColor: DARK.border,
        lineWidth: 0.25,
        cellPadding: 2.3,
      },
      bodyStyles: {
        fillColor: DARK.surface,
        textColor: DARK.text,
        fontSize: 7.4,
        lineColor: DARK.borderSubtle,
        lineWidth: 0.2,
        cellPadding: 2.2,
      },
      footStyles: {
        fillColor: DARK.surface2,
        textColor: DARK.text,
        fontSize: 7.6,
        fontStyle: "bold",
        lineColor: DARK.border,
        lineWidth: 0.3,
        cellPadding: 2.4,
      },
      alternateRowStyles: {
        fillColor: DARK.surfaceAlt,
      },
      columnStyles: {
        0: { cellWidth: 46, fontStyle: "bold" },
        1: { cellWidth: 24, halign: "center", textColor: DARK.muted },
        2: { cellWidth: 28, halign: "right" },
        3: { cellWidth: 28, halign: "right", textColor: DARK.reels },
        4: { cellWidth: 30, halign: "right", textColor: DARK.carousels },
        5: { cellWidth: 28, halign: "right", fontStyle: "bold", textColor: DARK.text },
        6: { cellWidth: 24, halign: "right", textColor: DARK.muted },
        7: { cellWidth: 24, halign: "right" },
        8: { cellWidth: 20, halign: "right", textColor: DARK.muted },
        9: { cellWidth: 21, halign: "right", fontStyle: "bold" },
      },
      head: [
        [
          "City Page & Handler",
          "Tier",
          "Published",
          "Reels Views",
          "Carousels + Posts",
          "Total Views",
          "Avg / Item",
          "Followers",
          "Stories",
          "Exec %",
        ],
      ],
      body: input.rows.map((r) => {
        const pubTotal =
          r.reelsUploaded + r.carouselsUploaded + r.singlePostsUploaded;
        return [
          `${r.cityName}${r.ownerLabel ? `\n${r.ownerLabel}` : ""}`,
          r.tierLabel,
          `${pubTotal} (${r.reelsUploaded}R/${r.carouselsUploaded}C/${r.singlePostsUploaded}P)`,
          fmt(r.reelOnlyViews),
          fmt(r.feedPostViews),
          fmt(r.totalViews),
          fmt(r.avgViewsPerItem),
          fmt(r.followersEnd),
          fmt(r.storiesShared),
          r.workRatePct !== null ? `${r.workRatePct}%` : "—",
        ];
      }),
      foot: [
        [
          `Fleet Total (${input.summary.totalPages} pages)`,
          "—",
          `${input.summary.totalPublished} items`,
          fmt(input.summary.reelOnlyViews),
          fmt(input.summary.carouselViews + input.summary.singlePostViews),
          fmt(input.summary.totalViews),
          fmt(input.summary.avgViewsPerItem),
          fmt(input.summary.followersEnd),
          fmt(input.summary.storiesShared),
          input.summary.fleetWorkPct !== null
            ? `${input.summary.fleetWorkPct}%`
            : "—",
        ],
      ],
    });

    drawFootersAllPages(
      doc,
      margin,
      `ClubX Tracker  •  Monthly All-Format Fleet Report (${input.cycleLabel})  •  Live Meta Graph API`
    );

    const safeCycle = input.cycleLabel.replace(/[^a-zA-Z0-9]+/g, "-");
    doc.save(`ClubX-Monthly-Fleet-Report-${safeCycle}.pdf`);
    emitToast(`Downloaded Monthly Fleet Dark PDF (${input.cycleLabel})`, "success");
    return true;
  } catch (err) {
    emitToast(
      err instanceof Error ? err.message : "Failed to generate Monthly Fleet PDF",
      "error"
    );
    return false;
  }
}
