import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

const CHUNK_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;

/**
 * Folds the lines of append-only files, remembering where each file was read to, so a grown file
 * reads only its new lines. A file that shrank was rewritten and is read again from the start.
 * Lines without `marker` are skipped before decoding; an unreadable file yields `initial()`.
 */
export function makeAppendedLineReader<T>(options: {
  readonly marker: string;
  readonly initial: () => T;
  readonly fold: (state: T, line: string) => T;
}) {
  const marker = new TextEncoder().encode(options.marker);
  const decoder = new TextDecoder();
  const read = new Map<string, { readonly offset: number; readonly state: T }>();

  const includesMarker = (bytes: Uint8Array, start: number, end: number) => {
    outer: for (let index = start; index <= end - marker.length; index += 1) {
      for (let offset = 0; offset < marker.length; offset += 1) {
        if (bytes[index + offset] !== marker[offset]) continue outer;
      }
      return true;
    }
    return false;
  };

  return (path: string) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const file = yield* fileSystem.open(path);
      const size = Number((yield* file.stat).size);
      const previous = read.get(path);
      let { offset, state } =
        previous !== undefined && previous.offset <= size
          ? previous
          : { offset: 0, state: options.initial() };
      while (offset < size) {
        const chunk = yield* file.readAlloc(Math.min(CHUNK_BYTES, size - offset), {
          position: BigInt(offset),
        });
        if (Option.isNone(chunk)) break;
        const bytes = chunk.value;
        let lineStart = 0;
        for (let index = 0; index < bytes.length; index += 1) {
          if (bytes[index] !== NEWLINE) continue;
          if (includesMarker(bytes, lineStart, index)) {
            state = options.fold(state, decoder.decode(bytes.subarray(lineStart, index)));
          }
          lineStart = index + 1;
        }
        // A partial last line is read again once it ends; a line longer than a chunk is skipped.
        if (lineStart === 0 && bytes.length < CHUNK_BYTES) break;
        offset += lineStart === 0 ? bytes.length : lineStart;
      }
      read.set(path, { offset, state });
      return state;
    }).pipe(
      Effect.scoped,
      Effect.orElseSucceed(() => read.get(path)?.state ?? options.initial()),
    );
}
