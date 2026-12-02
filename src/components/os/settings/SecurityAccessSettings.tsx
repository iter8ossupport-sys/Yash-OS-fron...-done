import { AccountSyncPanel } from "./AccountSyncPanel";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

export function SecurityAccessSettings() {
  return (
    <div>
      <SettingsSectionHeader
        title="Security & Access"
        description="Account credentials, authenticator verification, active sessions, and device sign-out."
      />
      <AccountSyncPanel />
    </div>
  );
}
