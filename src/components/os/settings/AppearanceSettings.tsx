import { Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  applyAppearanceUpdate,
  selectAppearanceSettings,
} from "@/lib/os/settings";
import { useOS } from "@/lib/os/store";
import type { Theme } from "@/lib/os/types";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

const THEME_OPTIONS: ReadonlyArray<{
  value: Theme;
  label: string;
  description: string;
  icon: typeof Moon;
}> = [
  {
    value: "dark",
    label: "Blue (Dark)",
    description: "Dark navy theme",
    icon: Moon,
  },
  {
    value: "light",
    label: "White (Light)",
    description: "High-clarity daylight theme",
    icon: Sun,
  },
  {
    value: "system",
    label: "System",
    description: "Match your device setting",
    icon: Monitor,
  },
];

export function AppearanceSettings() {
  const { state, update } = useOS();
  const { theme } = selectAppearanceSettings(state);

  const handleSelectTheme = (nextTheme: Theme) => {
    update((s) => {
      const res = applyAppearanceUpdate(s, { theme: nextTheme });
      return res.ok ? res.state : s;
    });
    const label =
      THEME_OPTIONS.find((o) => o.value === nextTheme)?.label ?? nextTheme;
    toast.success(`Theme set to ${label}`);
  };

  return (
    <div>
      <SettingsSectionHeader
        title="Appearance"
        description="Choose how Yash OS looks across desktop and mobile."
      />

      <div
        role="radiogroup"
        aria-label="Interface Theme"
        className="grid gap-3 sm:grid-cols-3"
      >
        {THEME_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = theme === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => handleSelectTheme(opt.value)}
              className={cn(
                "flex flex-col items-start rounded-xl border px-4 py-3.5 text-left transition-colors",
                active
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-glass-border bg-secondary/20 text-muted-foreground hover:bg-secondary/40 hover:text-foreground",
              )}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Icon
                  className={cn(
                    "h-4 w-4",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span>{opt.label}</span>
              </div>
              <span className="mt-1 text-xs text-muted-foreground">
                {opt.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
