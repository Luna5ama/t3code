import { describe, expect, it } from "vite-plus/test";

import {
  buildChildSessionTree,
  childSessionAncestors,
  childSessionDescendants,
  childSessionParentCandidates,
  planChildSessionOrder,
  withOpenChildSessions,
} from "./childSessions";
import { resolveChildSessionDrop, type ChildSessionDropTargets } from "./childSessionDrop";

const thread = (key: string, updatedAt = "2026-01-01T00:00:00.000Z") => ({ key, updatedAt });
const keyOf = (row: { readonly key: string }) => row.key;

describe("buildChildSessionTree", () => {
  it("nests listed children under a listed parent, newest first", () => {
    const rows = [
      thread("lead"),
      thread("old", "2026-01-01T00:00:00.000Z"),
      thread("new", "2026-01-02T00:00:00.000Z"),
    ];
    const tree = buildChildSessionTree(
      rows,
      new Map([
        ["old", "lead"],
        ["new", "lead"],
      ]),
      keyOf,
    );
    expect([...tree.nestedKeys]).toEqual(["old", "new"]);
    expect(tree.childrenByParent.get("lead")?.map(keyOf)).toEqual(["new", "old"]);
  });

  it("keeps a child at the top level while its parent is not listed", () => {
    const tree = buildChildSessionTree([thread("child")], new Map([["child", "gone"]]), keyOf);
    expect(tree.nestedKeys.size).toBe(0);
  });

  it("keeps a child at the top level after it moves to another project", () => {
    const tree = buildChildSessionTree(
      [
        { ...thread("lead"), projectId: "a" },
        { ...thread("moved"), projectId: "b" },
      ],
      new Map([["moved", "lead"]]),
      keyOf,
    );
    expect(tree.nestedKeys.size).toBe(0);
  });

  it("keeps every thread of a cycle at the top level", () => {
    const tree = buildChildSessionTree(
      [thread("a"), thread("b"), thread("c")],
      new Map([
        ["a", "b"],
        ["b", "a"],
        ["c", "a"],
      ]),
      keyOf,
    );
    expect([...tree.nestedKeys]).toEqual(["c"]);
  });

  it("expands only open parents and reveals the open thread's ancestors", () => {
    const rows = [thread("lead"), thread("worker"), thread("helper"), thread("other")];
    const tree = buildChildSessionTree(
      rows,
      new Map([
        ["worker", "lead"],
        ["helper", "worker"],
      ]),
      keyOf,
    );
    const top = rows.filter((row) => !tree.nestedKeys.has(row.key));
    expect(withOpenChildSessions(top, tree, () => false, keyOf).map(keyOf)).toEqual([
      "lead",
      "other",
    ]);
    const open = childSessionAncestors(tree, "helper");
    expect([...open]).toEqual(["worker", "lead"]);
    expect(withOpenChildSessions(top, tree, (key) => open.has(key), keyOf).map(keyOf)).toEqual([
      "lead",
      "worker",
      "helper",
      "other",
    ]);
    expect(childSessionDescendants(tree, "lead", keyOf).map(keyOf)).toEqual(["worker", "helper"]);
  });

  it("offers parents in the same project, leads first, never the thread's own subtree", () => {
    const row = (key: string, updatedAt: string, projectId = "p") => ({
      key,
      updatedAt,
      environmentId: "env",
      projectId,
    });
    const rows = [
      row("lead", "2026-01-01T00:00:00.000Z"),
      row("worker", "2026-01-02T00:00:00.000Z"),
      row("helper", "2026-01-03T00:00:00.000Z"),
      row("recent", "2026-01-05T00:00:00.000Z"),
      row("older", "2026-01-04T00:00:00.000Z"),
      row("elsewhere", "2026-01-06T00:00:00.000Z", "q"),
    ];
    const tree = buildChildSessionTree(
      rows,
      new Map([
        ["worker", "lead"],
        ["helper", "worker"],
      ]),
      keyOf,
    );
    expect(childSessionParentCandidates(tree, "recent", keyOf, 10).map(keyOf)).toEqual([
      "worker",
      "lead",
      "older",
      "helper",
    ]);
    expect(childSessionParentCandidates(tree, "worker", keyOf, 10).map(keyOf)).toEqual([
      "recent",
      "older",
    ]);
    const flat = buildChildSessionTree(rows, new Map(), keyOf);
    expect(childSessionParentCandidates(flat, "recent", keyOf, 2).map(keyOf)).toEqual([
      "older",
      "helper",
    ]);
  });

  it("orders keyed children after fresh ones and plans the fewest key writes", () => {
    const rows = [
      thread("lead"),
      thread("a", "2026-01-01T00:00:00.000Z"),
      thread("b", "2026-01-02T00:00:00.000Z"),
      thread("fresh", "2026-01-03T00:00:00.000Z"),
    ];
    const parents = new Map([
      ["a", "lead"],
      ["b", "lead"],
      ["fresh", "lead"],
    ]);
    const keys = new Map([
      ["a", "g"],
      ["b", "t"],
    ]);
    const tree = buildChildSessionTree(rows, parents, keyOf, keys);
    expect(tree.childrenByParent.get("lead")?.map(keyOf)).toEqual(["fresh", "a", "b"]);

    const spread = new Map(keys);
    for (const { key, orderKey } of planChildSessionOrder(["fresh", "b", "a"], keys, "b"))
      spread.set(key, orderKey);
    expect(
      buildChildSessionTree(rows, parents, keyOf, spread).childrenByParent.get("lead")?.map(keyOf),
    ).toEqual(["fresh", "b", "a"]);
    const keyed = planChildSessionOrder(["a", "fresh", "b"], keys, "fresh");
    expect(keyed).toEqual([{ key: "fresh", orderKey: expect.any(String) }]);
    expect(keyed[0]!.orderKey > "g" && keyed[0]!.orderKey < "t").toBe(true);
  });
});

describe("resolveChildSessionDrop", () => {
  const targets: ChildSessionDropTargets = {
    rows: [
      { key: "lead", parentKey: null, top: 0, bottom: 80 },
      { key: "worker", parentKey: "lead", top: 116, bottom: 152 },
      { key: "helper", parentKey: "lead", top: 153, bottom: 189 },
      { key: "solo", parentKey: null, top: 200, bottom: 280 },
    ],
    toggles: [{ parentKey: "lead", top: 80, bottom: 116 }],
    lists: [{ parentKey: "lead", top: 116, bottom: 189 }],
  };
  const resolve = (activeKey: string, pointerY: number, pulled = false) =>
    resolveChildSessionDrop(targets, {
      activeKey,
      currentParentKey: activeKey === "worker" || activeKey === "helper" ? "lead" : null,
      pointerY,
      pulled,
      canNestUnder: (parentKey) => parentKey !== activeKey && parentKey !== "lead-of-nothing",
    });

  it("nests on a pulled card, the toggle, or a slot in the child list", () => {
    expect(resolve("solo", 40)).toBeNull();
    expect(resolve("lead", 240, true)).toEqual({ kind: "nest", parentKey: "solo", via: "row" });
    expect(resolve("solo", 90)).toEqual({ kind: "nest", parentKey: "lead", via: "toggle" });
    expect(resolve("solo", 120)).toEqual({
      kind: "nest",
      parentKey: "lead",
      beforeKey: "worker",
      via: "list",
    });
    expect(resolve("solo", 185)).toEqual({
      kind: "nest",
      parentKey: "lead",
      beforeKey: null,
      via: "list",
    });
    const nestedToggle = {
      ...targets,
      toggles: [...targets.toggles, { parentKey: "worker", top: 140, bottom: 152 }],
    };
    expect(
      resolveChildSessionDrop(nestedToggle, {
        activeKey: "helper",
        currentParentKey: "lead",
        pointerY: 145,
        pulled: false,
        canNestUnder: () => true,
      }),
    ).toEqual({ kind: "nest", parentKey: "worker", via: "toggle" });
  });

  it("reorders a child in its list and detaches it anywhere else", () => {
    expect(resolve("worker", 185)).toEqual({
      kind: "nest",
      parentKey: "lead",
      beforeKey: null,
      via: "list",
    });
    expect(resolve("helper", 40)).toBeNull();
    expect(resolve("helper", 240)).toEqual({ kind: "detach" });
  });
});
