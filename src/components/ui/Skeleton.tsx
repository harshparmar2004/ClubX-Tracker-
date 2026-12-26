import type { ReactNode } from "react";

export function SkeletonBlock({
  className = "h-3.5 w-full",
}: {
  className?: string;
}) {
  return <div className={`skeleton-shimmer rounded-md ${className}`} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="space-y-1.5">
          <SkeletonBlock className="h-6 w-40" />
          <SkeletonBlock className="h-3.5 w-64" />
        </div>
        <SkeletonBlock className="h-8 w-24" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="card-kpi space-y-2 p-3.5">
            <SkeletonBlock className="h-3 w-20" />
            <SkeletonBlock className="h-6 w-16" />
            <SkeletonBlock className="h-2.5 w-28" />
          </div>
        ))}
      </div>
      <div className="card-surface space-y-3 p-4">
        <SkeletonBlock className="h-4 w-36" />
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonBlock key={i} className="h-8 w-full" />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="card-panel flex flex-col items-center justify-center px-6 py-10 text-center">
      {icon && (
        <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-primary">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-fg-muted">{description}</p>
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  );
}
