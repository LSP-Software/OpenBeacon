import type {
  devicePlatformSchema,
  notificationChannelSchema,
  notificationTypeSchema,
} from "@openbeacon/schemas";
import type { z } from "zod";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  summary: { type: string; code?: string };
  attachments: { filename: string; content: Buffer; contentId: string }[];
};

export type EmailConfig =
  | { transport: "none" }
  | { transport: "console"; fromAddress: string }
  | { transport: "resend"; fromAddress: string; apiKey: string }
  | {
      transport: "smtp";
      fromAddress: string;
      host: string;
      port: number;
      secure: boolean;
      requireTls: boolean;
      auth: { user: string; pass: string } | null;
    };

export type EmailTransport = {
  send: (message: EmailMessage) => Promise<void>;
  verify: () => Promise<void>;
};

export type EmailCodePurpose =
  | "sign-up"
  | "email-verification"
  | "password-reset"
  | "recovery-reset"
  | "sign-in"
  | "turn-on-sign-in-codes";

export type AlertDevice = {
  name: string;
  model: string | null;
  platform: z.infer<typeof devicePlatformSchema> | null;
};

export type SecurityAlert =
  | {
      type:
        | "password-changed"
        | "password-reset"
        | "recovery-phrase-changed"
        | "recovery-phrase-reset"
        | "sign-in-codes-turned-on"
        | "sign-in-codes-turned-off"
        | "account-deleted";
    }
  | { type: "other-sessions-signed-out"; device: AlertDevice | null }
  | { type: "device-removed"; device: AlertDevice }
  | {
      type: "new-sign-in";
      device: { model: string | null; platform: z.infer<typeof devicePlatformSchema> | null };
    }
  | { type: "viewer-linked"; browser: string | null; linkedBy: AlertDevice }
  | { type: "deletion-scheduled"; deletionDate: Date }
  | { type: "alerts-turned-off"; alerts: TurnedOffNotification[] };

export type TurnedOffNotification = {
  type: z.infer<typeof notificationTypeSchema>;
  channel: z.infer<typeof notificationChannelSchema>;
};

export const securityAlertSettings = {
  "new-sign-in": "NEW_SIGN_IN",
  "viewer-linked": "NEW_SIGN_IN",
  "password-changed": "PASSWORD_CHANGED",
  "password-reset": "PASSWORD_CHANGED",
  "recovery-phrase-changed": "RECOVERY_PHRASE_CHANGED",
  "recovery-phrase-reset": "RECOVERY_PHRASE_CHANGED",
  "other-sessions-signed-out": "OTHER_SESSIONS_SIGNED_OUT",
  "device-removed": "DEVICE_REMOVED",
  "deletion-scheduled": "DELETION_SCHEDULED",
  "sign-in-codes-turned-on": null,
  "sign-in-codes-turned-off": null,
  "account-deleted": null,
  "alerts-turned-off": null,
} as const satisfies Record<SecurityAlert["type"], TurnedOffNotification["type"] | null>;
