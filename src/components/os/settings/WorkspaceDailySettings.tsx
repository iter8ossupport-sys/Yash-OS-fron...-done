import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  COMMON_TIMEZONES,
  MAX_DAY_HOURS,
  MIN_DAY_HOURS,
  VALID_DAY_TYPES,
  applyDailyPreferencesUpdate,
  applyWorkspaceUpdate,
  getDetectedTimeZone,
  selectDailyPreferences,
  selectWorkspaceSettings,
} from "@/lib/os/settings";
import { useOS } from "@/lib/os/store";
import type { DayType, ReviewSettings } from "@/lib/os/types";
import {
  Button,
  Input,
  Label,
  Modal,
  Select,
  Textarea,
} from "@/components/os/ui";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

const REVIEW_PERIOD_OPTIONS: Array<{
  value: ReviewSettings["defaultPeriod"];
  label: string;
}> = [
  { value: "daily", label: "Daily overview" },
  { value: "weekly", label: "Weekly review" },
  { value: "monthly", label: "Monthly review" },
  { value: "history", label: "History" },
];

type DirectionFieldKey =
  "northStar" | "northStarLong" | "mission" | "trajectory" | "phases";

const DIRECTION_FIELD_LABELS: Record<DirectionFieldKey, string> = {
  northStar: "North Star",
  northStarLong: "Vision narrative",
  mission: "Mission",
  trajectory: "Founder trajectory",
  phases: "Strategic phases",
};

export function WorkspaceDailySettings() {
  const { state, update } = useOS();
  const daily = selectDailyPreferences(state);
  const workspace = selectWorkspaceSettings(state);
  const detectedTz = getDetectedTimeZone();

  const collegeHours = daily.dayTypeHours["College Day"];
  const nonCollegeHours = daily.dayTypeHours["Non-College Day"];
  const weekendHours = daily.dayTypeHours["Weekend/Holiday"];
  const customHours = daily.dayTypeHours.Custom;

  // Operating & Review defaults state
  const [timeZone, setTimeZone] = useState(daily.timeZone);
  const [weekStartDay, setWeekStartDay] = useState<0 | 1>(daily.weekStartDay);
  const [defaultDayType, setDefaultDayType] = useState<DayType>(
    daily.defaultDayType,
  );
  const [hourInputs, setHourInputs] = useState<Record<DayType, string>>(() => ({
    "College Day": String(collegeHours),
    "Non-College Day": String(nonCollegeHours),
    "Weekend/Holiday": String(weekendHours),
    Custom: String(customHours),
  }));
  const [defaultPeriod, setDefaultPeriod] = useState<
    ReviewSettings["defaultPeriod"]
  >(workspace.defaultReviewPeriod);
  const [timer, setTimer] = useState(daily.timer);
  const [constraints, setConstraints] = useState(daily.constraints);
  const [opError, setOpError] = useState<string | null>(null);

  // Single-field Direction & Identity editor state (never 5 giant boxes at once)
  const [editingField, setEditingField] = useState<DirectionFieldKey | null>(
    null,
  );
  const [draftText, setDraftText] = useState("");
  const [draftPhases, setDraftPhases] = useState<string[]>([]);
  const [directionError, setDirectionError] = useState<string | null>(null);

  useEffect(() => {
    setTimeZone(daily.timeZone);
    setWeekStartDay(daily.weekStartDay);
    setDefaultDayType(daily.defaultDayType);
    setHourInputs({
      "College Day": String(collegeHours),
      "Non-College Day": String(nonCollegeHours),
      "Weekend/Holiday": String(weekendHours),
      Custom: String(customHours),
    });
    setTimer(daily.timer);
    setConstraints(daily.constraints);
    setOpError(null);
  }, [
    daily.timeZone,
    daily.weekStartDay,
    daily.defaultDayType,
    collegeHours,
    nonCollegeHours,
    weekendHours,
    customHours,
    daily.timer,
    daily.constraints,
  ]);

  useEffect(() => {
    setDefaultPeriod(workspace.defaultReviewPeriod);
  }, [workspace.defaultReviewPeriod]);

  const timeZoneOptions = COMMON_TIMEZONES.map((tz) => ({
    value: tz.value,
    label: tz.value === "auto" ? `Automatic (${detectedTz})` : tz.label,
  }));

  const parseHourInputs = (): Record<DayType, number> | null => {
    const map = {} as Record<DayType, number>;
    for (const dt of VALID_DAY_TYPES) {
      const raw = hourInputs[dt]?.trim() ?? "";
      if (!raw) {
        setOpError(`${dt}: enter hours (${MIN_DAY_HOURS}–${MAX_DAY_HOURS}).`);
        return null;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < MIN_DAY_HOURS || num > MAX_DAY_HOURS) {
        setOpError(
          `${dt}: daily hours must be between ${MIN_DAY_HOURS} and ${MAX_DAY_HOURS}.`,
        );
        return null;
      }
      map[dt] = Math.round(num * 2) / 2;
    }
    return map;
  };

  const handleSaveOperating = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedHours = parseHourInputs();
    if (!parsedHours) {
      toast.error("Fix invalid daily hour values.");
      return;
    }

    const dailyPatch = {
      timeZone,
      weekStartDay,
      defaultDayType,
      dayTypeHours: parsedHours,
      timer,
      constraints,
    };

    const dailyCheck = applyDailyPreferencesUpdate(state, dailyPatch);
    if (!dailyCheck.ok) {
      setOpError(dailyCheck.error);
      toast.error(dailyCheck.error);
      return;
    }

    const wsCheck = applyWorkspaceUpdate(dailyCheck.state, {
      defaultReviewPeriod: defaultPeriod,
    });
    if (!wsCheck.ok) {
      setOpError(wsCheck.error);
      toast.error(wsCheck.error);
      return;
    }

    setOpError(null);
    update((s) => {
      const d = applyDailyPreferencesUpdate(s, dailyPatch);
      if (!d.ok) return s;
      const w = applyWorkspaceUpdate(d.state, {
        defaultReviewPeriod: defaultPeriod,
      });
      return w.ok ? w.state : d.state;
    });
    toast.success("Preferences saved");
  };

  const openDirectionEditor = (field: DirectionFieldKey) => {
    setDirectionError(null);
    if (field === "phases") {
      setDraftPhases([...workspace.foundation.phases]);
    } else {
      setDraftText(workspace.foundation[field]);
    }
    setEditingField(field);
  };

  const handleSaveDirectionField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingField) return;
    const foundationPatch =
      editingField === "phases"
        ? { phases: draftPhases }
        : { [editingField]: draftText };

    const check = applyWorkspaceUpdate(state, {
      foundation: foundationPatch,
    });
    if (!check.ok) {
      setDirectionError(check.error);
      return;
    }

    update((s) => {
      const next = applyWorkspaceUpdate(s, { foundation: foundationPatch });
      return next.ok ? next.state : s;
    });
    toast.success(`${DIRECTION_FIELD_LABELS[editingField]} updated`);
    setEditingField(null);
  };

  const directionItems: Array<{
    key: DirectionFieldKey;
    label: string;
    value: string;
  }> = [
    {
      key: "northStar",
      label: "North Star",
      value: workspace.foundation.northStar,
    },
    {
      key: "northStarLong",
      label: "Vision narrative",
      value: workspace.foundation.northStarLong,
    },
    {
      key: "mission",
      label: "Mission",
      value: workspace.foundation.mission,
    },
    {
      key: "trajectory",
      label: "Founder trajectory",
      value: workspace.foundation.trajectory,
    },
    {
      key: "phases",
      label: "Strategic phases",
      value: workspace.foundation.phases.join(" · "),
    },
  ];

  return (
    <div className="divide-y divide-glass-border/50">
      <SettingsSectionHeader
        title="Workspace & Daily Preferences"
        description="Operating schedule defaults and strategic direction."
      />

      {/* Operating & Review Defaults */}
      <form onSubmit={handleSaveOperating} className="space-y-5 pb-7">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="pref-timezone">Time Zone</Label>
            <Select
              value={timeZone}
              onChange={(v) => setTimeZone(v)}
              options={timeZoneOptions}
            />
          </div>

          <div>
            <Label>Week Start Day</Label>
            <div
              role="radiogroup"
              aria-label="Week Start Day"
              className="grid grid-cols-2 gap-2"
            >
              {[
                { value: 1 as const, label: "Monday" },
                { value: 0 as const, label: "Sunday" },
              ].map((opt) => {
                const active = weekStartDay === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setWeekStartDay(opt.value)}
                    className={cn(
                      "h-10 rounded-xl border px-3 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-glass-border bg-secondary/20 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <Label>Default Day Type</Label>
            <Select
              value={defaultDayType}
              onChange={(v) => setDefaultDayType(v as DayType)}
              options={VALID_DAY_TYPES.map((dt) => ({ value: dt, label: dt }))}
            />
          </div>

          <div>
            <Label>Default Reviews View</Label>
            <Select
              value={defaultPeriod}
              onChange={(v) =>
                setDefaultPeriod(v as ReviewSettings["defaultPeriod"])
              }
              options={REVIEW_PERIOD_OPTIONS}
            />
          </div>
        </div>

        {/* Working Hours per Day Type */}
        <div>
          <Label>Working Hours per Day Type (0–16h)</Label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {VALID_DAY_TYPES.map((dt) => (
              <div key={dt} className="space-y-1">
                <label
                  htmlFor={`hours-${dt}`}
                  className="block truncate text-xs text-muted-foreground"
                >
                  {dt}
                </label>
                <Input
                  id={`hours-${dt}`}
                  type="number"
                  min={MIN_DAY_HOURS}
                  max={MAX_DAY_HOURS}
                  step={0.5}
                  value={hourInputs[dt]}
                  onChange={(e) => {
                    const val = e.target.value;
                    setHourInputs((prev) => ({ ...prev, [dt]: val }));
                    if (opError) setOpError(null);
                  }}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Execution Timer Toggle Row */}
        <div className="flex items-center justify-between gap-4 border-y border-glass-border/40 py-3.5">
          <div>
            <div className="text-sm font-medium text-foreground">
              Show Execution Timer
            </div>
            <p className="text-xs text-muted-foreground">
              Display countdown ring while running tasks in Execute.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={timer}
            aria-label="Show Execution Timer"
            onClick={() => setTimer((prev) => !prev)}
            className={cn(
              "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
              timer
                ? "border-primary bg-primary"
                : "border-glass-border bg-secondary",
            )}
          >
            <span
              className={cn(
                "inline-block h-4 w-4 rounded-full bg-white transition-transform",
                timer ? "translate-x-6" : "translate-x-1",
              )}
            />
          </button>
        </div>

        {/* Operating Constraints */}
        <div>
          <Label htmlFor="daily-constraints">Planning Constraint</Label>
          <Input
            id="daily-constraints"
            maxLength={1000}
            value={constraints}
            onChange={(e) => {
              setConstraints(e.target.value);
              if (opError) setOpError(null);
            }}
            placeholder="e.g. No meetings before 14:00."
          />
        </div>

        {opError && (
          <p role="alert" className="text-xs text-destructive">
            {opError}
          </p>
        )}

        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="sm">
            Save preferences
          </Button>
        </div>
      </form>

      {/* Strategic Direction & Identity (individual-field deliberate editing) */}
      <section
        data-testid="section-direction-identity"
        className="space-y-4 pt-6"
      >
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Direction &amp; Identity
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Foundational direction shown in Home, the sidebar, and Goals. Edit
            one field at a time.
          </p>
        </div>

        <div className="divide-y divide-glass-border/40">
          {directionItems.map((item) => (
            <div
              key={item.key}
              className="flex items-start justify-between gap-4 py-3 first:pt-1 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </div>
                <div className="mt-0.5 text-sm text-foreground break-words">
                  {item.value || "Not set"}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => openDirectionEditor(item.key)}
                aria-label={`Edit ${item.label}`}
                className="shrink-0"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Single-field Direction Editor Modal */}
      <Modal
        open={Boolean(editingField)}
        title={
          editingField ? `Edit ${DIRECTION_FIELD_LABELS[editingField]}` : ""
        }
        onClose={() => setEditingField(null)}
        className="max-w-md"
      >
        {editingField && (
          <form onSubmit={handleSaveDirectionField} className="space-y-4">
            {editingField === "phases" ? (
              <div className="space-y-2">
                <Label>Strategic phases</Label>
                {draftPhases.map((ph, idx) => (
                  <Input
                    key={idx}
                    aria-label={`Strategic phase ${idx + 1}`}
                    value={ph}
                    onChange={(e) =>
                      setDraftPhases((prev) =>
                        prev.map((item, j) =>
                          j === idx ? e.target.value : item,
                        ),
                      )
                    }
                  />
                ))}
              </div>
            ) : editingField === "northStarLong" ||
              editingField === "mission" ? (
              <div>
                <Label htmlFor="direction-edit-textarea">
                  {DIRECTION_FIELD_LABELS[editingField]}
                </Label>
                <Textarea
                  id="direction-edit-textarea"
                  rows={3}
                  maxLength={600}
                  value={draftText}
                  onChange={(e) => {
                    setDraftText(e.target.value);
                    if (directionError) setDirectionError(null);
                  }}
                />
              </div>
            ) : (
              <div>
                <Label htmlFor="direction-edit-input">
                  {DIRECTION_FIELD_LABELS[editingField]}
                </Label>
                <Input
                  id="direction-edit-input"
                  maxLength={editingField === "northStar" ? 200 : 600}
                  value={draftText}
                  onChange={(e) => {
                    setDraftText(e.target.value);
                    if (directionError) setDirectionError(null);
                  }}
                />
              </div>
            )}

            {directionError && (
              <p role="alert" className="text-xs text-destructive">
                {directionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingField(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm">
                Save
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
