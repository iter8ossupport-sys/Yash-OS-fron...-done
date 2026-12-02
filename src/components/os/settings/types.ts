import {
  Bell,
  HardDrive,
  KeyRound,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  User,
  type LucideIcon,
} from "lucide-react";

export type SettingsCategory =
  | "profile"
  | "security"
  | "appearance"
  | "workspace"
  | "notifications"
  | "data"
  | "system";

export type SettingsGroupId = "account" | "preferences" | "data_system";

export interface SettingsGroupMeta {
  id: SettingsGroupId;
  label: string;
}

export const SETTINGS_GROUPS: readonly SettingsGroupMeta[] = [
  { id: "account", label: "Account" },
  { id: "preferences", label: "Preferences" },
  { id: "data_system", label: "Data & System" },
];

export interface SettingsCategoryMeta {
  id: SettingsCategory;
  group: SettingsGroupId;
  label: string;
  description: string;
  icon: LucideIcon;
}

export const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    id: "profile",
    group: "account",
    label: "Profile & Identity",
    description: "Manage your display name and profile photo.",
    icon: User,
  },
  {
    id: "security",
    group: "account",
    label: "Security & Access",
    description: "Credentials, authenticator, active sessions, and sign-out.",
    icon: KeyRound,
  },
  {
    id: "appearance",
    group: "preferences",
    label: "Appearance",
    description: "Choose how Yash OS looks across your devices.",
    icon: Palette,
  },
  {
    id: "workspace",
    group: "preferences",
    label: "Workspace & Daily",
    description:
      "Operating schedule, execution timer, and strategic direction.",
    icon: SlidersHorizontal,
  },
  {
    id: "notifications",
    group: "preferences",
    label: "Notifications",
    description: "Reminder and alert support status.",
    icon: Bell,
  },
  {
    id: "data",
    group: "data_system",
    label: "Data & Storage",
    description: "Cloud sync, local workspace import, and backups.",
    icon: HardDrive,
  },
  {
    id: "system",
    group: "data_system",
    label: "System & Privacy",
    description: "Application version and privacy boundaries.",
    icon: ShieldCheck,
  },
];
