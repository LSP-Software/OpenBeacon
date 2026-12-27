import { expect, test } from "bun:test";
import * as database from "@openbeacon/database/enums";
import { DeviceIcon, FeedbackSource, GroupRole, HistoryShare, NotificationType } from "./enums.ts";

test("matches the database enums so the package builds without prisma generate", () => {
  expect(DeviceIcon).toEqual(database.DeviceIcon);
  expect(FeedbackSource).toEqual(database.FeedbackSource);
  expect(GroupRole).toEqual(database.GroupRole);
  expect(HistoryShare).toEqual(database.HistoryShare);
  expect(NotificationType).toEqual(database.NotificationType);
});
