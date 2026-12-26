export function ProgressBar({
  current,
  target,
  tone = "accent",
  showFraction = true,
  label,
}: {
  current: number;
  target: number;
  tone?: "accent" | "success" | "warning" | "danger" | "neutral";
  showFraction?: boolean;
  label?: string;
}) {
  const pct =
    target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 100;
  const resolvedTone =
    tone === "accent"
      ? current >= target
        ? "success"
        : current === 0
          ? "danger"
          : "warning"
      : tone;

  const fillClass = {
    accent: "bg-primary",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    neutral: "bg-incomplete",
  }[resolvedTone];

  return (
    <div className="w-full min-w-0">
      {(label || showFraction) && (
        <div className="mb-1 flex items-center justify-between text-[11px]">
          {label ? <span className="text-fg-muted">{label}</span> : <span />}
          {showFraction && (
            <span className="font-semibold tabular-nums text-fg">
              {current}/{target}
            </span>
          )}
        </div>
      )}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
