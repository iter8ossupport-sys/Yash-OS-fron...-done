import { SettingsSectionHeader } from "./SettingsSectionHeader";

export function NotificationSettings() {
  return (
    <div>
      <SettingsSectionHeader
        title="Notifications"
        description="Reminder and alert support status in Yash OS."
      />

      <div className="divide-y divide-glass-border/50 text-sm">
        <div className="flex flex-col gap-1 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="font-medium text-foreground">
              Push &amp; audio reminders
            </div>
            <p className="text-xs text-muted-foreground">
              Background browser push notifications and audio chimes are not
              active in this version.
            </p>
          </div>
          <span className="text-xs text-muted-foreground">Inactive</span>
        </div>

        <div className="flex flex-col gap-1 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="font-medium text-foreground">
              Action confirmations &amp; Review Alerts
            </div>
            <p className="text-xs text-muted-foreground">
              In-app action confirmations use toasts. Analytical review
              thresholds are configured inside Reviews.
            </p>
          </div>
          <span className="text-xs font-medium text-success">Active</span>
        </div>
      </div>
    </div>
  );
}
