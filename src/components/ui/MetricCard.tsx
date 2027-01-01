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
  const accentStrip = {
    default: "bg-incomplete",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    accent: "bg-primary",
  }[tone];

  const iconCls = {
    default: "bg-primary-soft text-primary",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    accent: "bg-primary-soft text-primary",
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
    <div className="card-kpi relative overflow-hidden px-3.5 py-3">
      {topAccent && (
        <div
          aria-hidden="true"
          className="ig-gradient-line absolute inset-x-0 top-0 h-[2px] opacity-85"
        />
      )}
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-[3px] ${accentStrip}`}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.05em] text-fg-subtle">
          {label}
        </span>
        {icon && (
          <div
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${iconCls}`}
          >
            {icon}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span
          className={`font-display text-xl font-semibold leading-none tracking-tight tabular-nums ${
            isPlaceholder ? "text-fg-muted" : "text-fg"
          }`}
        >
          {value}
        </span>
        {badge && (
          <span
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${badgeCls}`}
          >
            {badge}
          </span>
        )}
      </div>
      {subtext && (
        <p className="mt-1 truncate text-[11px] text-fg-muted">{subtext}</p>
      )}
    </div>
  );
}
