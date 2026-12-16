"use client";

import { useState, useEffect, type ComponentType } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { cn } from "@/utils/cn";
import { Button, Card } from "@/components/UI";
import {
  IconAlert,
  IconBell,
  IconBriefcase,
  IconChart,
  IconFile,
  IconLock,
  IconMail,
  IconMessage,
  IconShield,
  IconStar,
  IconTrend,
  IconUsers,
  IconWallet,
} from "@/components/Icons";
import { useI18n } from "@/i18n";
import useAuthStore from "@/store/authStore";
import { useAdmin } from "../hooks/useAdmin";
import { AdminOperationsOverview } from "../components/AdminOperationsOverview";
import { AdminVerificationList } from "../components/AdminVerificationList";
import { BanManagementPanel } from "../components/BanManagementPanel";
import { AdminChatViewer } from "../components/AdminChatViewer";
import { AdminUserDirectory } from "../components/AdminUserDirectory";
import { AdminProjectsPanel } from "../components/AdminProjectsPanel";
import { AdminReviewsPanel } from "../components/AdminReviewsPanel";
import { AdminAnalytics } from "../components/AdminAnalytics";
import { AdminSystemLogs } from "../components/AdminSystemLogs";
import { AdminSupportTicketsPanel } from "../components/AdminSupportTicketsPanel";
import { AdminDisputesPanel } from "../components/AdminDisputesPanel";
import { AdminMessagingCenter } from "../components/AdminMessagingCenter";
import { AdminContactWarnings } from "../components/AdminContactWarnings";

type AdminTab =
  | "overview"
  | "verifications"
  | "users"
  | "projects"
  | "reviews"
  | "disputes"
  | "bans"
  | "warnings"
  | "chats"
  | "messaging"
  | "analytics"
  | "logs"
  | "support";

type IconType = ComponentType<{ width?: number; height?: number; className?: string }>;

/** Navigation, grouped like the rest of the platform. */
const GROUPS: { label: string; items: { id: AdminTab; label: string; icon: IconType }[] }[] = [
  {
    label: "adm.group.main",
    items: [
      { id: "overview", label: "adm.tab.overview", icon: IconChart },
      { id: "analytics", label: "adm.tab.analytics", icon: IconTrend },
    ],
  },
  {
    label: "adm.group.people",
    items: [
      { id: "verifications", label: "adm.tab.verifications", icon: IconShield },
      { id: "users", label: "adm.tab.users", icon: IconUsers },
    ],
  },
  {
    label: "adm.group.work",
    items: [
      { id: "projects", label: "adm.tab.projects", icon: IconBriefcase },
      { id: "reviews", label: "adm.tab.reviews", icon: IconStar },
      { id: "disputes", label: "adm.tab.disputes", icon: IconAlert },
    ],
  },
  {
    label: "adm.group.comms",
    items: [
      { id: "messaging", label: "adm.tab.messaging", icon: IconMail },
      { id: "chats", label: "adm.tab.chats", icon: IconMessage },
      { id: "support", label: "adm.tab.support", icon: IconBell },
    ],
  },
  {
    label: "adm.group.safety",
    items: [
      { id: "warnings", label: "adm.tab.warnings", icon: IconAlert },
      { id: "bans", label: "adm.tab.bans", icon: IconLock },
      { id: "logs", label: "adm.tab.logs", icon: IconFile },
    ],
  },
];

const VALID_TABS: Record<string, AdminTab> = {
  ...Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.id] as const))),
  verification: "verifications",
  dispute: "disputes",
};

export function AdminPage() {
  const { t } = useI18n();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab")?.toLowerCase();

  const [tab, setTab] = useState<AdminTab>(() => (urlTab && VALID_TABS[urlTab]) || "overview");

  useEffect(() => {
    if (urlTab && VALID_TABS[urlTab]) setTab(VALID_TABS[urlTab]);
  }, [urlTab]);

  function openTab(id: AdminTab) {
    setTab(id);
    // Keep the section in the URL so refresh / sharing a link opens it again.
    router.replace(`/admin?tab=${id}`, { scroll: false });
  }

  const {
    stats,
    analytics,
    escrow,
    disputes,
    verifications,
    incompleteVerifications,
    loading,
    error,
    actionLoading,
    refetch,
    approve,
    reject,
  } = useAdmin({
    loadOverview: user?.role === "ADMIN" && tab === "overview",
    loadVerifications: user?.role === "ADMIN" && (tab === "overview" || tab === "verifications"),
  });

  if (user?.role !== "ADMIN") {
    return (
      <div className="max-w-7xl mx-auto py-20 text-center">
        <p className="text-slate-500">{t("ad.accessDenied")}</p>
        <Link href="/login" className="inline-block mt-4">
          <Button variant="secondary">{t("auth.signin")}</Button>
        </Link>
      </div>
    );
  }

  const badges: Partial<Record<AdminTab, number>> = {
    verifications: verifications?.length ?? 0,
    disputes: disputes?.length ?? 0,
  };
  const current = GROUPS.flatMap((g) => g.items).find((i) => i.id === tab);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-copper">{t("adm.kicker")}</p>
          <h1 className="mt-1 text-2xl font-extrabold sm:text-3xl">{current ? t(current.label) : t("adm.title")}</h1>
          <p className="mt-1 text-sm text-slate-500">{t("adm.welcome", { name: user.name })}</p>
        </div>
        <Link href="/admin/finance">
          <Button className="bg-emerald-600 hover:bg-emerald-700 text-white shadow" icon={<IconWallet width={16} height={16} />}>
            {t("adm.finance")}
          </Button>
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        {/* Section navigation: vertical on desktop, scrollable row on phones */}
        <nav aria-label={t("adm.title")} className="lg:sticky lg:top-24 lg:self-start">
          <Card className="p-2 flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
            {GROUPS.map((g) => (
              <div key={g.label} className="contents lg:block lg:mb-2">
                <p className="hidden lg:block px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                  {t(g.label)}
                </p>
                {g.items.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={tab === id ? "page" : undefined}
                    onClick={() => openTab(id)}
                    className={cn(
                      "flex shrink-0 items-center gap-2.5 rounded-lg px-3 min-h-10 text-sm font-semibold transition whitespace-nowrap lg:w-full",
                      tab === id
                        ? "bg-brand-teal text-white"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                    )}
                  >
                    <Icon width={16} height={16} />
                    <span className="flex-1 text-start">{t(label)}</span>
                    {badges[id] ? (
                      <span
                        className={cn(
                          "min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold",
                          tab === id ? "bg-white/25 text-white" : "bg-brand-copper text-white",
                        )}
                      >
                        {badges[id]}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ))}
          </Card>
        </nav>

        <div className="min-w-0 space-y-6">
          {error && tab !== "overview" && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 flex justify-between items-center">
              <span>{error}</span>
              <Button size="sm" variant="ghost" onClick={() => refetch()}>
                {t("common.retry")}
              </Button>
            </div>
          )}

          {tab === "verifications" && (
            <AdminVerificationList
              verifications={verifications}
              incompleteVerifications={incompleteVerifications}
              actionLoading={actionLoading}
              onApprove={approve}
              onReject={reject}
            />
          )}
          {tab === "users" && <AdminUserDirectory />}
          {tab === "projects" && <AdminProjectsPanel />}
          {tab === "reviews" && <AdminReviewsPanel />}
          {tab === "disputes" && <AdminDisputesPanel />}
          {tab === "bans" && <BanManagementPanel />}
          {tab === "warnings" && <AdminContactWarnings />}
          {tab === "chats" && <AdminChatViewer />}
          {tab === "messaging" && <AdminMessagingCenter />}
          {tab === "analytics" && <AdminAnalytics />}
          {tab === "logs" && <AdminSystemLogs />}
          {tab === "support" && <AdminSupportTicketsPanel />}

          {tab === "overview" &&
            (loading ? (
              <Card className="p-12 text-center text-slate-500">{t("common.loading")}</Card>
            ) : (
              <>
                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 flex justify-between items-center">
                    <span>{error}</span>
                    <Button size="sm" variant="ghost" onClick={() => refetch()}>
                      {t("common.retry")}
                    </Button>
                  </div>
                )}
                {stats && analytics && escrow ? (
                  <AdminOperationsOverview
                    stats={stats}
                    analytics={analytics}
                    escrow={escrow}
                    disputes={disputes}
                    verifications={verifications}
                    actionLoading={actionLoading}
                    onApprove={approve}
                    onReject={reject}
                    onViewAllVerifications={() => openTab("verifications")}
                  />
                ) : null}
              </>
            ))}
        </div>
      </div>
    </div>
  );
}
