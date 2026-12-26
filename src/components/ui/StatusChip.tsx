import type { DailyStatus, PageStatus } from "@/lib/db/types";

const DAILY_STATUS_STYLES: Record<
  DailyStatus,
  { label: string; classes: string; dot: string }
> = {
  complete: {
    label: "Complete",
    classes: "bg-success-soft text-success border-success-border glow-chip-success",
    dot: "bg-success",
  },
  partial: {
    label: "Partial",
    classes: "bg-warning-soft text-warning border-warning-border glow-chip-warning",
    dot: "bg-warning",
  },
  missed: {
    label: "Missed",
    classes: "bg-danger-soft text-danger border-danger-border glow-chip-danger",
    dot: "bg-danger",
  },
  incomplete: {
    label: "Incomplete",
    classes: "bg-incomplete-soft text-incomplete border-incomplete-border glow-chip-incomplete",
    dot: "bg-incomplete",
  },
};

const PAGE_STATUS_STYLES: Record<
  PageStatus,
  { label: string; classes: string; dot: string }
> = {
  active: {
    label: "Active",
    classes: "bg-success-soft text-success border-success-border glow-chip-success",
    dot: "bg-success",
  },
  paused: {
    label: "Paused",
    classes: "bg-incomplete-soft text-incomplete border-incomplete-border glow-chip-incomplete",
    dot: "bg-incomplete",
  },
  error: {
    label: "Error",
    classes: "bg-danger-soft text-danger border-danger-border glow-chip-danger",
    dot: "bg-danger",
  },
};

export function DailyStatusChip({
  status,
  compact = false,
}: {
  status: DailyStatus;
  compact?: boolean;
}) {
  const cfg = DAILY_STATUS_STYLES[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-medium leading-none ${cfg.classes} ${
        compact ? "px-1.5 py-1 text-[11px]" : "px-2 py-1 text-[11px]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

export function PageStatusChip({ status }: { status: PageStatus }) {
  const cfg = PAGE_STATUS_STYLES[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium leading-none ${cfg.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}
