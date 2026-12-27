export const DeviceIcon = {
  phone: "phone",
  tablet: "tablet",
  phoneClassic: "phoneClassic",
  tabletPortrait: "tabletPortrait",
  star: "star",
  heart: "heart",
  flower: "flower",
  sun: "sun",
} as const;

export type DeviceIcon = (typeof DeviceIcon)[keyof typeof DeviceIcon];

export const FeedbackSource = {
  APP: "APP",
  WEB_VIEWER: "WEB_VIEWER",
} as const;

export type FeedbackSource = (typeof FeedbackSource)[keyof typeof FeedbackSource];

export const GroupRole = {
  OWNER: "OWNER",
  ADMIN: "ADMIN",
  MEMBER: "MEMBER",
} as const;

export type GroupRole = (typeof GroupRole)[keyof typeof GroupRole];

export const HistoryShare = {
  LAST_LOCATION: "LAST_LOCATION",
  HOURS_6: "HOURS_6",
  DAY_1: "DAY_1",
  WEEK_1: "WEEK_1",
  MAXIMUM: "MAXIMUM",
} as const;

export type HistoryShare = (typeof HistoryShare)[keyof typeof HistoryShare];

export const NotificationType = {
  PLACE_ALERTS: "PLACE_ALERTS",
  MEMBER_JOINED: "MEMBER_JOINED",
  MEMBER_LEFT: "MEMBER_LEFT",
  ROLE_CHANGED: "ROLE_CHANGED",
  NEW_SIGN_IN: "NEW_SIGN_IN",
  PASSWORD_CHANGED: "PASSWORD_CHANGED",
  RECOVERY_PHRASE_CHANGED: "RECOVERY_PHRASE_CHANGED",
  OTHER_SESSIONS_SIGNED_OUT: "OTHER_SESSIONS_SIGNED_OUT",
  DEVICE_REMOVED: "DEVICE_REMOVED",
  DELETION_SCHEDULED: "DELETION_SCHEDULED",
  CRASH_ALERTS: "CRASH_ALERTS",
  DRIVES: "DRIVES",
  FLIGHTS: "FLIGHTS",
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];
