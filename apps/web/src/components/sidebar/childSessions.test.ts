import { describe, expect, it } from "vite-plus/test";

import {
  buildChildSessionTree,
  childSessionAncestors,
  childSessionDescendants,
  childSessionParentCandidates,
  withOpenChildSessions,
} from "./childSessions";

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
});
