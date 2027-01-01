"use client";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { emitToast } from "@/components/ui/ToastProvider";

interface ExecutivePdfPayload {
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
    status: string;
    workPct: number;
  }>;
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function kindLabel(k: "reel" | "carousel" | "post"): string {
  if (k === "reel") return "Reel";
  if (k === "carousel") return "Carousel";
  return "Photo Post";
}

function cleanUrl(url: string | null): string {
  if (!url) return "—";
  return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
}

async function fetchLogoDataUrl(): Promise<string | null> {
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

export async function exportCityExecutivePdf(
  pageId: string,
  options?: { year?: number; month?: number }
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
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const margin = 14;

    // ─── PAGE 1: EXECUTIVE SUMMARY & ALL-FORMAT BREAKDOWN ───
    doc.setFillColor(12, 12, 22);
    doc.rect(0, 0, pageW, 34, "F");
    doc.setFillColor(139, 92, 246);
    doc.rect(0, 34, pageW, 1.4, "F");

    let textStartX = margin;
    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, "PNG", margin, 7, 18, 18);
        textStartX = margin + 22;
      } catch {
        // continue cleanly without image
      }
    }

    doc.setTextColor(244, 244, 248);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text(
      `ClubX ${data.page.cityName} — Executive Performance Report`,
      textStartX,
      15
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(175, 175, 198);
    const subtitleParts = [
      data.page.username ? `@${data.page.username}` : null,
      data.page.ownerLabel ? `Handler: ${data.page.ownerLabel}` : null,
      `Cycle: ${data.cycle.label}`,
      `Generated ${data.todayKey} (${data.timezone})`,
    ].filter(Boolean);
    doc.text(subtitleParts.join("  •  "), textStartX, 22);

    doc.setFontSize(8.5);
    doc.setTextColor(167, 139, 250);
    doc.text(
      `Daily Target: ${data.page.storyMin} Stories + ${data.page.reelMin} Reels (10:30 PM IST hard cutoff)  •  All-Format Views (Reels + Carousels + Photo Posts)`,
      textStartX,
      28.5
    );

    // KPI Cards Row (4 cards)
    const kpis = [
      {
        label: `${data.cycle.label.toUpperCase()} VIEWS`,
        val: fmt(data.cycleSummary.views),
        sub: `${fmt(data.cycleSummary.avgPerItem)} avg / item`,
      },
      {
        label: "LIVE FOLLOWERS",
        val: fmt(data.page.followers),
        sub: data.page.firstPostDate
          ? `Tracked since ${data.page.firstPostDate}`
          : "Active Meta API",
      },
      {
        label: "CONTENT PUBLISHED",
        val: `${fmt(data.cycleSummary.totalItems)} items`,
        sub: `${data.cycleSummary.reelsCount}R • ${data.cycleSummary.carouselsCount}C • ${data.cycleSummary.postsCount}P`,
      },
      {
        label: "EXECUTION & ENG.",
        val: `${data.cycleSummary.cycleWorkPct}%`,
        sub: `${data.cycleSummary.engRatePct}% eng • ${fmt(data.cycleSummary.storiesCycle)} stories`,
      },
    ];

    const gap = 3.5;
    const cardW = (pageW - margin * 2 - gap * 3) / 4;
    const cardY = 41;
    kpis.forEach((k, idx) => {
      const x = margin + idx * (cardW + gap);
      doc.setFillColor(248, 248, 252);
      doc.setDrawColor(224, 224, 236);
      doc.roundedRect(x, cardY, cardW, 21, 2.5, 2.5, "FD");
      doc.setFillColor(124, 58, 237);
      doc.rect(x, cardY, cardW, 1.2, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(108, 108, 128);
      doc.text(k.label, x + 3, cardY + 6.5);

      doc.setFontSize(13.5);
      doc.setTextColor(20, 20, 32);
      doc.text(k.val, x + 3, cardY + 13.5);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.3);
      doc.setTextColor(95, 95, 115);
      doc.text(k.sub, x + 3, cardY + 18.5);
    });

    // All-Format Performance Table (Selected Cycle vs All-Time)
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(20, 20, 32);
    doc.text(
      `All-Format Performance Breakdown (${data.cycle.label} vs. All-Time)`,
      margin,
      71
    );

    autoTable(doc, {
      startY: 74,
      margin: { left: margin, right: margin },
      theme: "grid",
      headStyles: {
        fillColor: [22, 22, 34],
        textColor: [244, 244, 248],
        fontSize: 8.5,
        fontStyle: "bold",
      },
      styles: {
        fontSize: 8.5,
        cellPadding: 2.6,
        textColor: [30, 30, 44],
      },
      head: [["Metric", `${data.cycle.label}`, "All-Time Tracked"]],
      body: [
        [
          "Total Views (All Formats)",
          fmt(data.cycleSummary.views),
          fmt(data.allTimeSummary.views),
        ],
        [
          "Reels Views & Count",
          `${fmt(data.cycleSummary.reelViews)} (${data.cycleSummary.reelsCount} reels • ${fmt(data.cycleSummary.avgPerReel)}/reel)`,
          `${fmt(data.allTimeSummary.reelViews)} (${data.allTimeSummary.reelsCount} reels • ${fmt(data.allTimeSummary.avgPerReel)}/reel)`,
        ],
        [
          "Carousels Views & Count",
          `${fmt(data.cycleSummary.carouselViews)} (${data.cycleSummary.carouselsCount} carousels)`,
          `${fmt(data.allTimeSummary.carouselViews)} (${data.allTimeSummary.carouselsCount} carousels)`,
        ],
        [
          "Photo Posts Views & Count",
          `${fmt(data.cycleSummary.postViews)} (${data.cycleSummary.postsCount} posts)`,
          `${fmt(data.allTimeSummary.postViews)} (${data.allTimeSummary.postsCount} posts)`,
        ],
        [
          "Total Reach",
          fmt(data.cycleSummary.reach),
          fmt(data.allTimeSummary.reach),
        ],
        [
          "Likes / Comments / Shares / Saves",
          `${fmt(data.cycleSummary.likes)} / ${fmt(data.cycleSummary.comments)} / ${fmt(data.cycleSummary.shares)} / ${fmt(data.cycleSummary.saved)}`,
          `${fmt(data.allTimeSummary.likes)} / ${fmt(data.allTimeSummary.comments)} / ${fmt(data.allTimeSummary.shares)} / ${fmt(data.allTimeSummary.saved)}`,
        ],
        [
          "Engagement Rate (Eng / Reach)",
          `${data.cycleSummary.engRatePct}%`,
          `${data.allTimeSummary.engRatePct}%`,
        ],
      ],
    });

    // Top 5 Viral Posts Table (Cycle)
    const afterSummaryY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? 145;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(20, 20, 32);
    doc.text(
      `Top 5 Viral Content — ${data.cycle.label} (All Formats + Live URLs)`,
      margin,
      afterSummaryY + 10
    );

    const topPosts =
      data.topCyclePosts.length > 0 ? data.topCyclePosts : data.topAllTimePosts;

    autoTable(doc, {
      startY: afterSummaryY + 13,
      margin: { left: margin, right: margin },
      theme: "striped",
      headStyles: {
        fillColor: [124, 58, 237],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: "bold",
      },
      styles: {
        fontSize: 7.8,
        cellPadding: 2.3,
        textColor: [28, 28, 42],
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
    });

    // ─── PAGE 2: LAST 7 DAYS DAILY EXECUTION LOG ───
    doc.addPage();
    doc.setFillColor(12, 12, 22);
    doc.rect(0, 0, pageW, 20, "F");
    doc.setFillColor(139, 92, 246);
    doc.rect(0, 20, pageW, 1.2, "F");

    doc.setTextColor(244, 244, 248);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12.5);
    doc.text(
      `ClubX ${data.page.cityName} — 7-Day Execution Log & Accountability`,
      margin,
      12.5
    );

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(20, 20, 32);
    doc.text("Last 7 Days Daily Deliverable Audit (10:30 PM IST Cutoff)", margin, 30);

    autoTable(doc, {
      startY: 33,
      margin: { left: margin, right: margin },
      theme: "grid",
      headStyles: {
        fillColor: [22, 22, 34],
        textColor: [244, 244, 248],
        fontSize: 8.5,
      },
      styles: {
        fontSize: 8.5,
        cellPadding: 2.8,
        textColor: [28, 28, 42],
      },
      head: [["Date", "Stories", "Reels", "Daily Execution %", "Status"]],
      body: data.last7Days.map((d) => [
        d.isToday ? `${d.dateKey} (Today)` : d.dateKey,
        `${d.storiesCount} / ${d.storyMin}`,
        `${d.reelsCount} / ${d.reelMin}`,
        `${d.workPct}%`,
        d.status.toUpperCase(),
      ]),
    });

    // Footer note on both pages
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(7.5);
      doc.setTextColor(120, 120, 140);
      doc.text(
        `ClubX Tracker • Live Meta Graph API Data • Page ${i} of ${pageCount}`,
        margin,
        doc.internal.pageSize.getHeight() - 8
      );
    }

    const safeCity = data.page.cityName.replace(/[^a-zA-Z0-9]+/g, "-");
    const safeCycle = data.cycle.label.replace(/[^a-zA-Z0-9]+/g, "-");
    doc.save(`ClubX-${safeCity}-Executive-Report-${safeCycle}.pdf`);
    emitToast(
      `Downloaded ClubX ${data.page.cityName} Executive PDF (${data.cycle.label})`,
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
