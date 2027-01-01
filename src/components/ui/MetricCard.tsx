import type { ReactNode } from "react";

export function MetricCard({
  label,
  value,
  subtext,
  icon,
  tone = "default",
  badge,
  topAccent = true,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: ReactNode;
  tone?: "default" | "success" | "warning" | "danger" | "accent";
  badge?: string;
  topAccent?: boolean;
}) {
  const topLineCls = {
    default: "bg-border-strong/70",
    success: "bg-success/85",
    warning: "bg-warning/85",
    danger: "bg-danger/85",
    accent: "ig-gradient-line",
  }[tone];

  const iconCls = {
    default: "border-primary-border/50 bg-primary-soft text-primary",
    success: "border-success-border/60 bg-success-soft text-success",
    warning: "border-warning-border/60 bg-warning-soft text-warning",
    danger: "border-danger-border/60 bg-danger-soft text-danger",
    accent: "border-primary-border/60 bg-primary-soft text-primary",
  }[tone];

  const badgeCls = {
    default: "border-border-strong bg-surface-2 text-fg-muted",
    success: "border-success-border bg-success-soft text-success",
    warning: "border-warning-border bg-warning-soft text-warning",
    danger: "border-danger-border bg-danger-soft text-danger",
    accent: "border-primary-border bg-primary-soft text-primary-light",
  }[tone];

  const isPlaceholder = value === "—" || value === "-" || value === "N/A";

  return (
    <div className="card-kpi group relative overflow-hidden px-4 py-3.5 transition-transform duration-200 hover:-translate-y-[1px]">
      {topAccent && (
        <div
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-[2px] opacity-85 transition-opacity duration-200 group-hover:opacity-100 ${topLineCls}`}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">
          {label}
        </span>
        {icon && (
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-transform duration-200 group-hover:scale-105 ${iconCls}`}
          >
            {icon}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-2">
        <span
          className={`font-display text-[22px] font-bold leading-none tracking-tight tabular-nums sm:text-[24px] ${
            isPlaceholder ? "text-fg-muted" : "text-fg"
          }`}
        >
          {value}
        </span>
        {badge && (
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${badgeCls}`}
          >
            {badge}
          </span>
        )}
      </div>
      {subtext && (
        <p className="mt-1.5 truncate text-[11.5px] text-fg-muted">{subtext}</p>
      )}
    </div>
  );
}
