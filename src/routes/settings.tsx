import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Glass } from "@/components/os/ui";
import {
  SETTINGS_CATEGORIES,
  SETTINGS_GROUPS,
  type SettingsCategory,
} from "@/components/os/settings/types";
import { ProfileSettings } from "@/components/os/settings/ProfileSettings";
import { SecurityAccessSettings } from "@/components/os/settings/SecurityAccessSettings";
import { AppearanceSettings } from "@/components/os/settings/AppearanceSettings";
import { WorkspaceDailySettings } from "@/components/os/settings/WorkspaceDailySettings";
import { NotificationSettings } from "@/components/os/settings/NotificationSettings";
import { DataStorageSettings } from "@/components/os/settings/DataStorageSettings";
import { SystemPrivacySettings } from "@/components/os/settings/SystemPrivacySettings";

type SettingsSearch = {
  section?: string | undefined;
};

const VALID_CATEGORIES: readonly SettingsCategory[] = [
  "profile",
  "security",
  "appearance",
  "workspace",
  "notifications",
  "data",
  "system",
];

function normalizeSectionParam(raw: unknown): SettingsCategory | undefined {
  if (typeof raw !== "string") return undefined;
  if (raw === "daily" || raw === "navigation") return "workspace";
  if (raw === "privacy") return "system";
  return VALID_CATEGORIES.includes(raw as SettingsCategory)
    ? (raw as SettingsCategory)
    : undefined;
}

export const Route = createFileRoute("/settings")({
  validateSearch: (s: Record<string, unknown>): SettingsSearch => ({
    section: normalizeSectionParam(s["section"]),
  }),
  head: () => ({
    meta: [
      { title: "Settings — Yash OS" },
      {
        name: "description",
        content:
          "Manage account, security, preferences, data synchronization, and privacy.",
      },
      { property: "og:title", content: "Settings — Yash OS" },
      {
        property: "og:description",
        content: "Manage your Yash OS settings.",
      },
    ],
  }),
  component: SettingsPage,
});

function renderSection(category: SettingsCategory) {
  switch (category) {
    case "profile":
      return <ProfileSettings />;
    case "security":
      return <SecurityAccessSettings />;
    case "appearance":
      return <AppearanceSettings />;
    case "workspace":
      return <WorkspaceDailySettings />;
    case "notifications":
      return <NotificationSettings />;
    case "data":
      return <DataStorageSettings />;
    case "system":
      return <SystemPrivacySettings />;
    default:
      return <ProfileSettings />;
  }
}

function SettingsPage() {
  const search = Route.useSearch();
  const nav = useNavigate();

  const activeCategory: SettingsCategory =
    normalizeSectionParam(search.section) || "profile";
  const isMobileSectionOpen = Boolean(search.section);

  const handleSelectCategory = (catId: SettingsCategory) => {
    nav({
      to: "/settings",
      search: { section: catId },
      replace: true,
    });
  };

  const handleBackToMobileList = () => {
    nav({
      to: "/settings",
      search: {},
      replace: true,
    });
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Mobile Back Navigation */}
      {isMobileSectionOpen && (
        <div className="md:hidden">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleBackToMobileList}
            className="-ml-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            All Settings
          </Button>
        </div>
      )}

      {/* Minimal Page Title */}
      <div className={cn(isMobileSectionOpen && "hidden md:block")}>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Settings
        </h1>
      </div>

      {/* Desktop Two-Column / Mobile Drill-down */}
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        {/* Compact Secondary Navigation */}
        <div
          className={cn(
            "w-full md:w-60 md:shrink-0",
            isMobileSectionOpen ? "hidden md:block" : "block",
          )}
        >
          <Glass className="p-3 md:sticky md:top-24">
            <nav aria-label="Settings Categories" className="space-y-4">
              {SETTINGS_GROUPS.map((group) => {
                const items = SETTINGS_CATEGORIES.filter(
                  (c) => c.group === group.id,
                );
                return (
                  <div key={group.id} className="space-y-0.5">
                    <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {group.label}
                    </div>
                    {items.map((cat) => {
                      const Icon = cat.icon;
                      const isActive = activeCategory === cat.id;

                      return (
                        <button
                          key={cat.id}
                          type="button"
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => handleSelectCategory(cat.id)}
                          className={cn(
                            "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors",
                            isActive
                              ? "bg-primary/15 font-medium text-foreground"
                              : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon
                              className={cn(
                                "h-4 w-4 shrink-0",
                                isActive
                                  ? "text-primary"
                                  : "text-muted-foreground",
                              )}
                            />
                            <span className="truncate">{cat.label}</span>
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 md:hidden" />
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>
          </Glass>
        </div>

        {/* Single Clean Content Surface */}
        <div
          className={cn(
            "min-w-0 flex-1",
            isMobileSectionOpen ? "block" : "hidden md:block",
          )}
        >
          <Glass className="p-5 sm:p-7">{renderSection(activeCategory)}</Glass>
        </div>
      </div>
    </div>
  );
}
