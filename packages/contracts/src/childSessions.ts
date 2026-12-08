import type { ThreadId } from "./baseSchemas.ts";

/**
 * A child session's parent rides on a reserved tag through `thread.tag.set`, so it needs no new
 * event. The prefix stays short: tags cap at 64 characters and imported thread ids run to 55.
 */
const CHILD_SESSION_PARENT_TAG_PREFIX = "t3:p=";

export function childSessionParentTag(parentThreadId: ThreadId | string): string {
  return `${CHILD_SESSION_PARENT_TAG_PREFIX}${parentThreadId}`;
}

/** The parent thread id a thread's tags name, or null. The first parent tag wins. */
export function readChildSessionParentId(
  tags: ReadonlyArray<string> | null | undefined,
): ThreadId | null {
  if (tags == null) return null;
  for (const tag of tags) {
    if (tag.startsWith(CHILD_SESSION_PARENT_TAG_PREFIX)) {
      const id = tag.slice(CHILD_SESSION_PARENT_TAG_PREFIX.length);
      if (id.length > 0) return id as ThreadId;
    }
  }
  return null;
}

/** Every parent tag on a thread, so a reparent can clear all of them. */
export function childSessionParentTags(tags: ReadonlyArray<string> | null | undefined): string[] {
  return (tags ?? []).filter((tag) => tag.startsWith(CHILD_SESSION_PARENT_TAG_PREFIX));
}

/** A child's place among its siblings: a fractional order key, meaningful only under its parent. */
const CHILD_SESSION_ORDER_TAG_PREFIX = "t3:o=";

export function childSessionOrderTag(orderKey: string): string {
  return `${CHILD_SESSION_ORDER_TAG_PREFIX}${orderKey}`;
}

export function readChildSessionOrderKey(
  tags: ReadonlyArray<string> | null | undefined,
): string | null {
  const tag = tags?.find((candidate) => candidate.startsWith(CHILD_SESSION_ORDER_TAG_PREFIX));
  const key = tag?.slice(CHILD_SESSION_ORDER_TAG_PREFIX.length);
  return key === undefined || key.length === 0 ? null : key;
}

/** Every order tag on a thread, so a move can clear all of them. */
export function childSessionOrderTags(tags: ReadonlyArray<string> | null | undefined): string[] {
  return (tags ?? []).filter((tag) => tag.startsWith(CHILD_SESSION_ORDER_TAG_PREFIX));
}
