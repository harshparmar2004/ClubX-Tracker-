import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { getSessionUser, toAccessContext } from "@/lib/auth/server";
import { isDemoModeEnabled } from "@/lib/db/pool";
import { getAppConfigPublic, listAlerts } from "@/lib/db/repository";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }

  const ctx = toAccessContext(user);
  const [config, activeAlerts] = await Promise.all([
    getAppConfigPublic(ctx),
    listAlerts(ctx, { unresolvedOnly: true }),
  ]);

  return (
    <AppShell
      user={user}
      activeAlertsCount={activeAlerts.length}
      demoMode={isDemoModeEnabled()}
      timezone={config.timezone}
    >
      {children}
    </AppShell>
  );
}
