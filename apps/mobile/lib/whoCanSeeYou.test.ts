import { expect, test } from "bun:test";
import { whoCanSeeYou } from "./whoCanSeeYou.ts";

const family = {
  name: "Family",
  members: [{ userId: "me" }, { userId: "sam" }],
};
const base = {
  hasPendingInvite: false,
  locationReady: true,
  noun: "phone",
  userId: "me",
};

test("nobody can see someone who has no group or is alone in one", () => {
  expect(whoCanSeeYou({ ...base, groups: [] })).toStartWith("Nobody.");
  expect(whoCanSeeYou({ ...base, groups: [], hasPendingInvite: true })).toContain("invite");
  expect(
    whoCanSeeYou({
      ...base,
      groups: [{ name: "Family", members: [{ userId: "me" }] }],
    }),
  ).toBe("Nobody yet. People will see you once they join Family.");
});

test("someone in several groups with you is counted once and you aren't counted", () => {
  expect(whoCanSeeYou({ ...base, groups: [family] })).toStartWith("1 person in Family");
  expect(
    whoCanSeeYou({
      ...base,
      groups: [family, { name: "Work", members: [...family.members, { userId: "jo" }] }],
    }),
  ).toStartWith("2 people in your groups");
});

test("never claims to be sharing while location is off", () => {
  expect(whoCanSeeYou({ ...base, groups: [family], locationReady: false })).toContain(
    "isn’t sharing yet",
  );
});
