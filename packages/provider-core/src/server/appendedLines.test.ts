import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeAppendedLineReader } from "./appendedLines.ts";

describe("makeAppendedLineReader", () => {
  it.effect("reads only new whole lines, and rereads a rewritten file", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(yield* fileSystem.makeTempDirectoryScoped(), "log.jsonl");
      const seen: string[] = [];
      const read = makeAppendedLineReader({
        marker: "name",
        initial: () => "",
        fold: (_, line) => {
          seen.push(line);
          return line;
        },
      });

      yield* fileSystem.writeFileString(file, "name=a\nskip\nname=b");
      expect(yield* read(file)).toBe("name=a");
      yield* fileSystem.writeFileString(file, "name=a\nskip\nname=b\nname=c\n");
      expect(yield* read(file)).toBe("name=c");
      expect(seen).toEqual(["name=a", "name=b", "name=c"]);

      yield* fileSystem.writeFileString(file, "name=z\n");
      expect(yield* read(file)).toBe("name=z");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
