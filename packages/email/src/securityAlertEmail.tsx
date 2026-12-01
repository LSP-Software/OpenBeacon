import { timezoneSchema } from "@openbeacon/schemas";
import { Text } from "@react-email/components";
import { renderAlertsTurnedOffEmail } from "./alertsTurnedOffEmail.tsx";
import { EmailDetails, EmailSubheading, renderEmailLayout } from "./layout.tsx";
import type { createSendEmail } from "./sender.ts";
import {
  type AlertDevice,
  type EmailMessage,
  type SecurityAlert,
  securityAlertSettings,
} from "./types.ts";

const secureGoogleAdvice =
  "Change your Google password, because someone may have used your Google account to sign in.";

const signOutOthersAdvice = "open Account → Password and security and tap Sign out other sessions.";

const secureAccountAdvice = (hasPassword: boolean) =>
  hasPassword
    ? "In the OpenBeacon app, change your password in Account → Password and security. That signs out every other device."
    : `${secureGoogleAdvice} After that, in the OpenBeacon app, ${signOutOthersAdvice}`;

const signedInAdvice = (hasPassword: boolean) =>
  `Someone else is signed in to your account. ${secureAccountAdvice(hasPassword)}`;

const platformNames = { android: "Android", ios: "iOS" } as const;

const describeDevice = (device: AlertDevice) => {
  const extra = [
    device.model && device.model !== device.name ? device.model : null,
    device.platform && platformNames[device.platform],
  ].filter(Boolean);
  return extra.length ? `${device.name} (${extra.join(", ")})` : device.name;
};

const alertCopy = (
  alert: Exclude<SecurityAlert, { type: "alerts-turned-off" }>,
  happenedAt: string,
  formatTime: (date: Date) => string,
  hasPassword: boolean,
): {
  subject: string;
  title: string;
  happened: string;
  details: { label: string; value: string }[];
  ifNotYou: string | null;
} => {
  switch (alert.type) {
    case "password-changed":
      return {
        subject: "Your OpenBeacon password was changed",
        title: "Password changed",
        happened: "Your OpenBeacon password was changed.",
        details: [{ label: "Changed at", value: happenedAt }],
        ifNotYou:
          "Use Forgot password on the app’s sign-in screen to choose a new password. That signs out every other device.",
      };
    case "password-reset":
      return {
        subject: "Your OpenBeacon password was reset",
        title: "Password reset",
        happened: "Your OpenBeacon password was reset, and every device was signed out.",
        details: [{ label: "Reset at", value: happenedAt }],
        ifNotYou:
          "Someone may be able to read your email. Secure your email account, then use Forgot password on the app’s sign-in screen to choose a new password.",
      };
    case "recovery-phrase-changed":
      return {
        subject: "Your OpenBeacon recovery phrase was changed",
        title: "Recovery phrase changed",
        happened: "Your OpenBeacon recovery phrase was changed. Your old phrase no longer works.",
        details: [{ label: "Changed at", value: happenedAt }],
        ifNotYou: `${signedInAdvice(hasPassword)} Then open Account → Recovery phrase and tap Change recovery phrase.`,
      };
    case "recovery-phrase-reset":
      return {
        subject: "Your OpenBeacon recovery phrase was reset",
        title: "Recovery phrase reset",
        happened: "Your OpenBeacon recovery phrase was reset. Your old phrase no longer works.",
        details: [{ label: "Reset at", value: happenedAt }],
        ifNotYou: `${signedInAdvice(hasPassword)} Then open Account → Recovery phrase and tap I’ve lost my phrase to set a new one.`,
      };
    case "other-sessions-signed-out":
      return {
        subject: "Your other OpenBeacon sessions were signed out",
        title: "Other sessions signed out",
        happened: `Every other session on your OpenBeacon account was signed out. Only ${
          alert.device ? alert.device.name : "the phone or tablet that did this"
        } is still signed in.`,
        details: [
          ...(alert.device
            ? [{ label: "Signed out by", value: describeDevice(alert.device) }]
            : []),
          { label: "Signed out at", value: happenedAt },
        ],
        ifNotYou: `Someone else is signed in to your account and may have signed you out. ${
          hasPassword
            ? "Use Forgot password on the app’s sign-in screen to choose a new password. That signs out every other device, including theirs."
            : `${secureGoogleAdvice} After that, sign in to the OpenBeacon app, then ${signOutOthersAdvice}`
        }`,
      };
    case "new-sign-in": {
      const platform = alert.device.platform && platformNames[alert.device.platform];
      const device =
        alert.device.model && platform
          ? `${alert.device.model} (${platform})`
          : (alert.device.model ?? (platform ? `${platform} device` : null));
      return {
        subject: "New sign-in to your OpenBeacon account",
        title: "New sign-in",
        happened: `New sign-in on ${
          device ?? "a phone or tablet"
        }. It can’t see anyone’s location until it’s set up.`,
        details: [
          ...(device ? [{ label: "Device", value: device }] : []),
          { label: "Signed in at", value: happenedAt },
        ],
        ifNotYou: `Someone else is signed in to your account. In the OpenBeacon app, open Account → Devices, tap ${
          alert.device.model ?? "the device you don’t know"
        } and tap Remove device. ${secureAccountAdvice(hasPassword)}`,
      };
    }
    case "viewer-linked":
      return {
        subject: "New sign-in to your OpenBeacon account",
        title: "New sign-in",
        happened: `${alert.linkedBy.name} linked a web viewer${
          alert.browser ? ` in ${alert.browser}` : ""
        }. It can see everything that phone can see, including history, for 30 days.`,
        details: [
          ...(alert.browser
            ? [
                {
                  label: "Web viewer",
                  value: `${alert.browser.charAt(0).toUpperCase()}${alert.browser.slice(1)}`,
                },
              ]
            : []),
          { label: "Linked by", value: describeDevice(alert.linkedBy) },
          { label: "Linked at", value: happenedAt },
        ],
        ifNotYou: `In the OpenBeacon app on a phone, open Account → Devices and sign out the web viewer. Someone may have used ${alert.linkedBy.name} to link it, so set a screen lock on it, or change its PIN if someone else might know it. To sign out every other phone and web viewer too, tap Sign out other sessions in Account → Password and security.`,
      };
    case "device-removed":
      return {
        subject: "A device was removed from your OpenBeacon account",
        title: "Device removed",
        happened: `${alert.device.name} was removed from your OpenBeacon account. It was signed out and won’t receive new locations.`,
        details: [
          { label: "Device", value: describeDevice(alert.device) },
          { label: "Removed at", value: happenedAt },
        ],
        ifNotYou: `${signedInAdvice(hasPassword)} To use the removed device again, sign in on it and set it up again.`,
      };
    case "deletion-scheduled":
      return {
        subject: "Your OpenBeacon account is scheduled for deletion",
        title: "Account deletion scheduled",
        happened:
          "Your OpenBeacon account is scheduled for deletion. Signing in to the app before then cancels the deletion.",
        details: [
          { label: "Requested at", value: happenedAt },
          { label: "Scheduled for", value: formatTime(alert.deletionDate) },
        ],
        ifNotYou: `Sign in to the app now to cancel it. ${secureAccountAdvice(hasPassword)}`,
      };
    case "sign-in-codes-turned-on":
      return {
        subject: "Sign-in codes are on for your OpenBeacon account",
        title: "Sign-in codes turned on",
        happened:
          "Signing in to OpenBeacon with your password now also needs a code we email to this address. Phones that are already signed in stay signed in.",
        details: [{ label: "Turned on at", value: happenedAt }],
        ifNotYou: signedInAdvice(hasPassword),
      };
    case "sign-in-codes-turned-off":
      return {
        subject: "Sign-in codes are off for your OpenBeacon account",
        title: "Sign-in codes turned off",
        happened:
          "Signing in to OpenBeacon now only needs your password. We no longer email a code when someone signs in.",
        details: [{ label: "Turned off at", value: happenedAt }],
        ifNotYou: `${signedInAdvice(hasPassword)} Then turn sign-in codes back on in Account → Password and security.`,
      };
    case "account-deleted":
      return {
        subject: "Your OpenBeacon account was deleted",
        title: "Account deleted",
        happened: "Your OpenBeacon account and its data were deleted.",
        details: [{ label: "Deleted at", value: happenedAt }],
        ifNotYou: null,
      };
  }
};

export const renderSecurityAlertEmail = async ({
  alert,
  at,
  timezone,
  hasPassword,
  serverName,
}: {
  alert: SecurityAlert;
  at: Date;
  timezone: string | null;
  hasPassword: boolean;
  serverName: string;
}): Promise<Omit<EmailMessage, "to"> & { cappable: boolean }> => {
  const formatTime = (date: Date) => formatAlertTime(date, timezone);
  if (alert.type === "alerts-turned-off") {
    const email = await renderAlertsTurnedOffEmail({
      alerts: alert.alerts,
      happenedAt: formatTime(at),
      signedInAdvice: signedInAdvice(hasPassword),
      serverName,
    });
    return { ...email, cappable: false };
  }
  const { subject, title, happened, details, ifNotYou } = alertCopy(
    alert,
    formatTime(at),
    formatTime,
    hasPassword,
  );
  const canTurnOff = securityAlertSettings[alert.type] !== null;
  const cappable =
    alert.type === "new-sign-in" ||
    alert.type === "viewer-linked" ||
    alert.type === "deletion-scheduled";
  const rendered = await renderEmailLayout({
    serverName,
    title,
    preview: happened,
    children: (
      <>
        <Text style={{ margin: "0 0 16px" }}>{happened}</Text>
        <EmailDetails rows={details} />
        {ifNotYou && (
          <>
            <EmailSubheading>If this wasn’t you</EmailSubheading>
            <Text style={{ margin: 0 }}>{ifNotYou}</Text>
          </>
        )}
      </>
    ),
    ...(canTurnOff
      ? {
          footerNote:
            "To choose which emails you get, open the OpenBeacon app and go to Account → Notifications.",
        }
      : {}),
  });
  return { subject, summary: { type: `alert:${alert.type}` }, ...rendered, cappable };
};

export const createSendSecurityAlertEmail =
  ({
    sendEmail,
    serverName,
  }: {
    sendEmail: ReturnType<typeof createSendEmail>;
    serverName: string;
  }) =>
  async ({
    to,
    userId,
    ...alert
  }: Omit<Parameters<typeof renderSecurityAlertEmail>[0], "serverName"> & {
    to: string;
    userId: string;
  }) => {
    const { cappable, ...email } = await renderSecurityAlertEmail({ ...alert, serverName });
    return sendEmail({ to, ...email, userId, cap: cappable ? "alerts" : null });
  };

export const formatAlertTime = (date: Date, timezone: string | null) => {
  const zone = timezone && timezoneSchema.safeParse(timezone).success ? timezone : "UTC";
  const format = (timeZone: string, withDate: boolean) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      ...(withDate ? { weekday: "long", day: "numeric", month: "long", year: "numeric" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  const local = format(zone, true);
  if (
    date.toLocaleString("en-GB", { timeZone: zone }) ===
    date.toLocaleString("en-GB", { timeZone: "UTC" })
  ) {
    return local;
  }
  const sameDay =
    date.toLocaleDateString("en-GB", { timeZone: zone }) ===
    date.toLocaleDateString("en-GB", { timeZone: "UTC" });
  return `${local} (${format("UTC", !sameDay)})`;
};
