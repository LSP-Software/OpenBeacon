import { describe, expect, test } from "bun:test";
import {
  describeGroupEvent,
  describePlaceVisit,
  groupByDay,
  mergeHistoryItems,
} from "./groupHistory.ts";

type GroupEvent = Parameters<typeof describeGroupEvent>[0]["event"];

const sam = { userId: "sam", name: "Sam King" };
const alex = { userId: "alex", name: "Alex" };
const me = { userId: "me", name: "Me" };

const event = (fields: Partial<GroupEvent> & Pick<GroupEvent, "type">): GroupEvent => ({
  kind: "group",
  id: "event",
  at: new Date(),
  role: null,
  name: null,
  previousName: null,
  emoji: null,
  actor: null,
  subject: null,
  ...fields,
});

const describe_ = (fields: Partial<GroupEvent> & Pick<GroupEvent, "type">) =>
  describeGroupEvent({
    event: event(fields),
    memberName: (userId) => (userId === "sam" ? "Dad" : null),
    userId: "me",
  });

describe("group event wording", () => {
  test("uses private nicknames, then account names, and says you for this account", () => {
    expect(describe_({ type: "MEMBER_REMOVED", actor: sam, subject: alex })).toBe(
      "Dad removed Alex",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: me, role: "ADMIN" })).toBe(
      "Dad made you an admin",
    );
  });

  test("an event type this build doesn't know has no wording", () => {
    expect(describe_({ type: "SEATS_CHANGED" as GroupEvent["type"], actor: sam })).toBeNull();
  });

  test("describes role changes, including demotions and people changing their own role", () => {
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: alex, role: "OWNER" })).toBe(
      "Dad made Alex an owner",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: me, subject: alex, role: "MEMBER" })).toBe(
      "You changed Alex’s role to member",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: me, role: "MEMBER" })).toBe(
      "Dad changed your role to member",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: null, role: "MEMBER" })).toBe(
      "Dad changed a deleted account’s role to member",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: me, subject: me, role: "ADMIN" })).toBe(
      "You became an admin",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: sam, role: "OWNER" })).toBe(
      "Dad became an owner",
    );
  });

  test("describes asking for someone’s location", () => {
    expect(describe_({ type: "LOCATION_UPDATE_REQUESTED", actor: sam, subject: alex })).toBe(
      "Dad asked for Alex’s location",
    );
    expect(describe_({ type: "LOCATION_UPDATE_REQUESTED", actor: me, subject: sam })).toBe(
      "You asked for Dad’s location",
    );
    expect(describe_({ type: "LOCATION_UPDATE_REQUESTED", actor: alex, subject: me })).toBe(
      "Alex asked for your location",
    );
    expect(describe_({ type: "LOCATION_UPDATE_REQUESTED", actor: null, subject: alex })).toBe(
      "A deleted account asked for Alex’s location",
    );
    expect(describe_({ type: "LOCATION_UPDATE_REQUESTED", actor: sam, subject: null })).toBe(
      "Dad asked for a deleted account’s location",
    );
  });

  test("names a deleted account without its old name", () => {
    expect(describe_({ type: "MEMBER_REMOVED", actor: null, subject: alex })).toBe(
      "A deleted account removed Alex",
    );
    expect(describe_({ type: "ROLE_CHANGED", actor: sam, subject: null, role: "OWNER" })).toBe(
      "Dad made a deleted account an owner",
    );
    expect(describe_({ type: "ACCOUNT_DELETED" })).toBe("A member deleted their account");
  });

  test("describes joins, leaves, renames and places", () => {
    expect(describe_({ type: "MEMBER_JOINED", subject: alex, role: "MEMBER" })).toBe("Alex joined");
    expect(describe_({ type: "MEMBER_JOINED", subject: alex, role: "ADMIN" })).toBe(
      "Alex joined as an admin",
    );
    expect(describe_({ type: "MEMBER_LEFT", subject: me })).toBe("You left the group");
    expect(
      describe_({ type: "GROUP_RENAMED", actor: alex, name: "Kings", previousName: "Family" }),
    ).toBe("Alex renamed the group from “Family” to “Kings”");
    expect(describe_({ type: "GROUP_RENAMED", actor: alex, name: "Kings" })).toBe(
      "Alex renamed the group to “Kings”",
    );
    expect(describe_({ type: "GROUP_RENAMED", actor: alex, previousName: "Family" })).toBe(
      "Alex renamed the group",
    );
    expect(describe_({ type: "GROUP_IMAGE_CHANGED", actor: alex })).toBe(
      "Alex changed the group picture",
    );
    expect(describe_({ type: "PLACE_ADDED", actor: sam, name: "Home", emoji: "🏠" })).toBe(
      "Dad added 🏠 Home",
    );
    expect(
      describe_({
        type: "PLACE_UPDATED",
        actor: sam,
        name: "Gran's",
        emoji: "👵",
        previousName: "Home",
      }),
    ).toBe("Dad renamed “Home” to “Gran's”");
    expect(describe_({ type: "PLACE_UPDATED", actor: sam, name: "Home", emoji: "🏠" })).toBe(
      "Dad edited 🏠 Home",
    );
    expect(describe_({ type: "PLACE_DELETED", actor: sam, name: "Home", emoji: "🏠" })).toBe(
      "Dad deleted 🏠 Home",
    );
  });
});

describe("history by day", () => {
  test("splits newest-first items into Today, Yesterday and older days", () => {
    const now = new Date(2026, 10, 15, 18, 0);
    const sections = groupByDay({
      items: [
        { id: "a", at: new Date(2026, 10, 15, 17, 42) },
        { id: "b", at: new Date(2026, 10, 15, 0, 1) },
        { id: "c", at: new Date(2026, 10, 14, 23, 59) },
        { id: "d", at: new Date(2026, 10, 12, 9, 0) },
      ],
      now,
    });
    expect(sections.map((section) => section.title.slice(0, 9))).toEqual([
      "Today",
      "Yesterday",
      expect.not.stringMatching(/Today|Yesterday/),
    ]);
    expect(sections.map((section) => section.items.map((item) => item.id))).toEqual([
      ["a", "b"],
      ["c"],
      ["d"],
    ]);
  });

  test("treats yesterday across a month boundary", () => {
    const sections = groupByDay({
      items: [{ at: new Date(2026, 10, 30, 22, 0) }],
      now: new Date(2026, 11, 1, 8, 0),
    });
    expect(sections[0]?.title).toBe("Yesterday");
  });
});

describe("place visit wording", () => {
  const visit = (direction: "ARRIVE" | "LEAVE", userId: string) => ({
    direction,
    userId,
    deviceName: "Sam’s Pixel",
  });

  test("names the phone and says whether it arrived or left", () => {
    expect(
      describePlaceVisit({
        visit: visit("ARRIVE", "sam"),
        ownerNames: ["Dad", "Sam"],
        userId: "me",
      }),
    ).toEqual({ arrived: true, device: "Dad’s Pixel", action: "arrived at" });
    expect(
      describePlaceVisit({ visit: visit("LEAVE", "me"), ownerNames: ["Sam"], userId: "me" }),
    ).toEqual({ arrived: false, device: "Your Pixel", action: "left" });
  });
});

describe("merging server history with this phone's Drives and Crash alerts", () => {
  const at = (iso: string) => new Date(iso);
  const serverItems = [
    { id: "s1", at: at("2026-11-30T15:00:00Z") },
    { id: "s2", at: at("2026-11-30T10:00:00Z") },
  ];
  const extraItems = [
    { id: "drive", at: at("2026-11-30T12:00:00Z") },
    { id: "crash", at: at("2026-11-30T09:00:00Z") },
  ];

  test("sorts everything newest first when the server has nothing older", () => {
    expect(
      mergeHistoryItems({ extraItems, hasOlder: false, serverItems }).map((item) => item.id),
    ).toEqual(["s1", "drive", "s2", "crash"]);
  });

  test("holds back items older than the last server item until older history loads", () => {
    expect(
      mergeHistoryItems({ extraItems, hasOlder: true, serverItems }).map((item) => item.id),
    ).toEqual(["s1", "drive", "s2"]);
  });
});
