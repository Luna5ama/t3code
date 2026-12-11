/**
 * Where a dragged thread would land as a child session. Targets are read from the rows' places
 * without their sorting shift: the rows shift aside mid-drag, and a target read from the shifted
 * rows would jump away as soon as the list froze around it.
 */
export type ChildSessionDrop =
  /** Nest under `parentKey`; with `beforeKey` (a sibling, or null for the end) also take that place. */
  | {
      readonly kind: "nest";
      readonly parentKey: string;
      readonly beforeKey?: string | null;
      readonly via: "row" | "toggle" | "list";
    }
  /** A dragged child leaves its parent for the top level. */
  | { readonly kind: "detach" };

interface Band {
  readonly top: number;
  readonly bottom: number;
}

export interface ChildSessionDropTargets {
  /** Cards in list order; `parentKey` is the parent whose child list holds the card. */
  readonly rows: ReadonlyArray<Band & { readonly key: string; readonly parentKey: string | null }>;
  readonly toggles: ReadonlyArray<Band & { readonly parentKey: string }>;
  readonly lists: ReadonlyArray<Band & { readonly parentKey: string }>;
}

export function readChildSessionDropTargets(list: HTMLElement): ChildSessionDropTargets {
  // The live shift, mid-transition included, so the rect minus it is the unshifted place.
  const shiftOf = (element: Element) => {
    let shift = 0;
    for (let item = element.closest("li"); item !== null && list.contains(item);) {
      const transform = getComputedStyle(item).transform;
      if (transform !== "none") shift += new DOMMatrixReadOnly(transform).m42;
      item = item.parentElement?.closest("li") ?? null;
    }
    return shift;
  };
  const band = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const shift = shiftOf(element);
    return { top: rect.top - shift, bottom: rect.bottom - shift };
  };
  return {
    rows: [
      ...list.querySelectorAll<HTMLElement>("[data-sidebar-row]:not([data-child-toggle])"),
    ].map((row) => ({
      ...band(row),
      key: row.dataset.sidebarRow!,
      parentKey: row.closest<HTMLElement>("ul[data-child-list]")?.dataset.childList ?? null,
    })),
    toggles: [...list.querySelectorAll<HTMLElement>("[data-child-toggle]")].map((toggle) => ({
      ...band(toggle),
      parentKey: toggle.dataset.childToggle!,
    })),
    lists: [...list.querySelectorAll<HTMLElement>("ul[data-child-list]")].map((childList) => ({
      ...band(childList),
      parentKey: childList.dataset.childList!,
    })),
  };
}

export function resolveChildSessionDrop(
  targets: ChildSessionDropTargets,
  input: {
    readonly activeKey: string;
    /** The dragged thread's current parent, or null at the top level. */
    readonly currentParentKey: string | null;
    readonly pointerY: number;
    /** Pulled far enough right to nest under the card under the pointer. */
    readonly pulled: boolean;
    readonly canNestUnder: (parentKey: string) => boolean;
  },
): ChildSessionDrop | null {
  const { activeKey, currentParentKey, pulled, canNestUnder } = input;
  const y = input.pointerY;
  const within = (band: Band) => y >= band.top && y < band.bottom;
  const row = targets.rows.find((candidate) => candidate.key !== activeKey && within(candidate));
  if (row !== undefined && pulled && canNestUnder(row.key)) {
    return { kind: "nest", parentKey: row.key, via: "row" };
  }
  // A nested parent's toggle sits inside its parent's list, so it wins over the list.
  const toggle = targets.toggles.find((candidate) => within(candidate));
  if (toggle !== undefined && canNestUnder(toggle.parentKey)) {
    return { kind: "nest", parentKey: toggle.parentKey, via: "toggle" };
  }
  const list = targets.lists
    .filter(
      (candidate) =>
        within(candidate) &&
        (candidate.parentKey === currentParentKey || canNestUnder(candidate.parentKey)),
    )
    .toSorted((left, right) => left.bottom - left.top - (right.bottom - right.top))[0];
  if (list !== undefined) {
    const next = targets.rows.find(
      (candidate) =>
        candidate.parentKey === list.parentKey &&
        candidate.key !== activeKey &&
        (candidate.top + candidate.bottom) / 2 > y,
    );
    return { kind: "nest", parentKey: list.parentKey, beforeKey: next?.key ?? null, via: "list" };
  }
  if (currentParentKey === null) return null;
  // Over its own parent or that parent's toggle, a child has not left yet.
  if (row?.key === currentParentKey || toggle?.parentKey === currentParentKey) return null;
  return { kind: "detach" };
}
