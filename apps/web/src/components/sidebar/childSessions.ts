import { generateSpreadPinOrderKeys, pinOrderKeyBetween } from "@t3tools/shared/pinOrderKey";

export interface ChildSessionTree<T> {
  /** Threads drawn under a listed parent instead of at the top level. */
  readonly nestedKeys: ReadonlySet<string>;
  readonly childrenByParent: ReadonlyMap<string, readonly T[]>;
  readonly parentByChild: ReadonlyMap<string, string>;
  readonly threadByKey: ReadonlyMap<string, T>;
}

const EMPTY_TREE = {
  nestedKeys: new Set<string>(),
  childrenByParent: new Map<string, never[]>(),
  parentByChild: new Map<string, string>(),
};

/**
 * Nests each listed thread under its listed parent in the same project; any other thread, and
 * every thread of a cycle, stays top level. Children without an order key lead, newest first,
 * so fresh workers show on top; the rest follow their keys.
 */
export function buildChildSessionTree<
  T extends {
    readonly updatedAt: string;
    readonly environmentId?: string;
    readonly projectId?: string;
  },
>(
  threads: readonly T[],
  parents: ReadonlyMap<string, string>,
  keyOf: (thread: T) => string,
  orderKeys: ReadonlyMap<string, string> = new Map(),
): ChildSessionTree<T> {
  const byKey = new Map(threads.map((thread) => [keyOf(thread), thread] as const));
  const empty = { ...EMPTY_TREE, threadByKey: byKey };
  if (parents.size === 0) return empty;
  const parentByChild = new Map<string, string>();
  for (const key of byKey.keys()) {
    const parentKey = parents.get(key);
    const parent = parentKey === undefined ? undefined : byKey.get(parentKey);
    const child = byKey.get(key)!;
    if (
      parentKey !== undefined &&
      parent !== undefined &&
      parent.environmentId === child.environmentId &&
      parent.projectId === child.projectId
    ) {
      parentByChild.set(key, parentKey);
    }
  }
  const inCycle = [...parentByChild.keys()].filter((key) => {
    let cursor = parentByChild.get(key);
    for (let steps = 0; cursor !== undefined && steps <= parentByChild.size; steps += 1) {
      if (cursor === key) return true;
      cursor = parentByChild.get(cursor);
    }
    return false;
  });
  for (const key of inCycle) parentByChild.delete(key);
  if (parentByChild.size === 0) return empty;
  const childrenByParent = new Map<string, T[]>();
  for (const [child, parent] of parentByChild) {
    const list = childrenByParent.get(parent) ?? [];
    list.push(byKey.get(child)!);
    childrenByParent.set(parent, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((left, right) => {
      const leftKey = orderKeys.get(keyOf(left));
      const rightKey = orderKeys.get(keyOf(right));
      if (leftKey === undefined || rightKey === undefined) {
        return (
          (leftKey === undefined ? 0 : 1) - (rightKey === undefined ? 0 : 1) ||
          right.updatedAt.localeCompare(left.updatedAt)
        );
      }
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    });
  }
  return {
    nestedKeys: new Set(parentByChild.keys()),
    childrenByParent,
    parentByChild,
    threadByKey: byKey,
  };
}

/** The parents to keep open so `key` stays visible. */
export function childSessionAncestors(
  tree: ChildSessionTree<unknown>,
  key: string | null,
): ReadonlySet<string> {
  const ancestors = new Set<string>();
  let cursor = key === null ? undefined : tree.parentByChild.get(key);
  while (cursor !== undefined && !ancestors.has(cursor)) {
    ancestors.add(cursor);
    cursor = tree.parentByChild.get(cursor);
  }
  return ancestors;
}

/** `list` with every open parent followed by its children, depth first. */
export function withOpenChildSessions<T>(
  list: readonly T[],
  tree: ChildSessionTree<T>,
  isOpen: (parentKey: string) => boolean,
  keyOf: (thread: T) => string,
): readonly T[] {
  if (tree.childrenByParent.size === 0) return list;
  const out: T[] = [];
  const visit = (thread: T) => {
    out.push(thread);
    const key = keyOf(thread);
    const children = tree.childrenByParent.get(key);
    if (children !== undefined && isOpen(key)) for (const child of children) visit(child);
  };
  for (const thread of list) visit(thread);
  return out;
}

type NestableThread = {
  readonly updatedAt: string;
  readonly environmentId: string;
  readonly projectId: string;
};

/** A listed thread in the same project that is not `key`, its current parent, or under it. */
export function canNestChildSession<T extends NestableThread>(
  tree: ChildSessionTree<T>,
  key: string,
  parentKey: string,
): boolean {
  const self = tree.threadByKey.get(key);
  const parent = tree.threadByKey.get(parentKey);
  if (self === undefined || parent === undefined) return false;
  if (parentKey === key || tree.parentByChild.get(key) === parentKey) return false;
  if (parent.environmentId !== self.environmentId || parent.projectId !== self.projectId)
    return false;
  return childSessionAncestors(tree, parentKey).has(key) === false;
}

/** Threads `key` can be nested under. Threads that already lead child sessions come first, then recent. */
export function childSessionParentCandidates<T extends NestableThread>(
  tree: ChildSessionTree<T>,
  key: string,
  keyOf: (thread: T) => string,
  limit: number,
): T[] {
  const leads = (thread: T) => (tree.childrenByParent.has(keyOf(thread)) ? 1 : 0);
  return [...tree.threadByKey.values()]
    .filter((thread) => canNestChildSession(tree, key, keyOf(thread)))
    .sort(
      (left, right) => leads(right) - leads(left) || right.updatedAt.localeCompare(left.updatedAt),
    )
    .slice(0, limit);
}

/**
 * Order keys that place `movedKey` where it sits in `orderedKeys`. One key when both neighbors
 * have keys to split; otherwise every sibling gets a fresh spread key in the new order.
 */
export function planChildSessionOrder(
  orderedKeys: readonly string[],
  orderKeys: ReadonlyMap<string, string>,
  movedKey: string,
): ReadonlyArray<{ readonly key: string; readonly orderKey: string }> {
  const index = orderedKeys.indexOf(movedKey);
  if (index === -1) return [];
  const before = index > 0 ? orderedKeys[index - 1]! : null;
  const after = index < orderedKeys.length - 1 ? orderedKeys[index + 1]! : null;
  const beforeKey = before === null ? null : (orderKeys.get(before) ?? undefined);
  const afterKey = after === null ? null : (orderKeys.get(after) ?? undefined);
  if (beforeKey !== undefined && afterKey !== undefined) {
    const orderKey = pinOrderKeyBetween(beforeKey, afterKey);
    if (orderKey !== null) return [{ key: movedKey, orderKey }];
  }
  const spread = generateSpreadPinOrderKeys(orderedKeys.length);
  return orderedKeys.flatMap((key, position) =>
    orderKeys.get(key) === spread[position] ? [] : [{ key, orderKey: spread[position]! }],
  );
}

/** Every thread nested at any depth under `parentKey`. */
export function childSessionDescendants<T>(
  tree: ChildSessionTree<T>,
  parentKey: string,
  keyOf: (thread: T) => string,
): readonly T[] {
  const out: T[] = [];
  const visit = (key: string) => {
    for (const child of tree.childrenByParent.get(key) ?? []) {
      out.push(child);
      visit(keyOf(child));
    }
  };
  visit(parentKey);
  return out;
}
