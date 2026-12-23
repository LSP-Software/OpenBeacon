import { describe, expect, test } from "bun:test";
import { setupChecklist } from "./setupChecklist.ts";

const me = { userId: "me", role: "OWNER" as const };
const sam = { userId: "sam", role: "MEMBER" as const };
const ready = {
  groups: [{ members: [me] }],
  hasPlace: false,
  hasRecoveryPhrase: false,
  notificationsEnabled: true,
  userId: "me",
};

describe("setupChecklist", () => {
  test("waits until everything has loaded so finished items never flash up as unfinished", () => {
    expect(setupChecklist({ ...ready, groups: undefined })).toBeNull();
    expect(setupChecklist({ ...ready, hasPlace: undefined })).toBeNull();
    expect(setupChecklist({ ...ready, hasRecoveryPhrase: undefined })).toBeNull();
    expect(setupChecklist({ ...ready, notificationsEnabled: null })).toBeNull();
  });

  test("an owner alone in their group is asked to invite people and add a place", () => {
    expect(setupChecklist(ready)).toEqual([
      { id: "invite", done: false },
      { id: "place", done: false },
      { id: "recovery", done: false },
    ]);
  });

  test("inviting is done once someone else has joined", () => {
    expect(setupChecklist({ ...ready, groups: [{ members: [me, sam] }] })).toContainEqual({
      id: "invite",
      done: true,
    });
  });

  test("someone joining another group doesn't finish inviting to the group being asked about", () => {
    expect(
      setupChecklist({ ...ready, groups: [{ members: [me] }, { members: [sam, me] }] }),
    ).toContainEqual({ id: "invite", done: false });
  });

  test("a plain member can't invite or add places, so isn't asked to", () => {
    expect(
      setupChecklist({
        ...ready,
        groups: [
          {
            members: [
              { userId: "sam", role: "OWNER" },
              { ...me, role: "MEMBER" },
            ],
          },
        ],
      }),
    ).toEqual([{ id: "recovery", done: false }]);
  });

  test("someone without a group is asked for one first", () => {
    expect(setupChecklist({ ...ready, groups: [], notificationsEnabled: false })).toEqual([
      { id: "notifications", done: false },
      { id: "group", done: false },
      { id: "recovery", done: false },
    ]);
  });
});
