import "./env.ts";
import { checkImageStorage } from "@openbeacon/api/checkStorage.ts";
import { s3Client } from "@openbeacon/api/s3client.ts";
import { createSecurityAlerts } from "@openbeacon/auth/securityAlerts.ts";
import { closeSharedCache } from "@openbeacon/cache";
import { prisma } from "@openbeacon/database";
import {
  checkEmail,
  emailEnabled,
  emailUnreachableCode,
  sendSecurityAlertEmail,
} from "@openbeacon/email";
import {
  checkServices as checkConnections,
  checkOptionalServices,
  errorCode,
} from "@openbeacon/shared";

const pendingAlerts = new Set<Promise<unknown>>();

export const services = {
  db: prisma,
  s3: s3Client,
  securityAlerts: createSecurityAlerts({
    db: prisma,
    sendSecurityAlertEmail: emailEnabled ? sendSecurityAlertEmail : null,
    runInBackground: (task) => {
      pendingAlerts.add(task);
      void task.finally(() => pendingAlerts.delete(task));
    },
  }),
};

export const waitForSecurityAlerts = async () => {
  await Promise.all(pendingAlerts);
};

export const checkServices = async () => {
  await checkConnections({
    PostgreSQL: () => services.db.$queryRaw`SELECT 1`,
    "Image storage": checkImageStorage,
  });
  if (!emailEnabled) return;
  await checkOptionalServices({
    Email: {
      check: checkEmail,
      isUnreachable: (error) => errorCode(error) === emailUnreachableCode,
    },
  });
};

export const closeServices = async () => {
  await waitForSecurityAlerts();
  services.s3.destroy();
  closeSharedCache();
  await services.db.$disconnect();
};
