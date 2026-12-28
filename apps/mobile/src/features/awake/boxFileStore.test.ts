import { AwakeBoxFiles } from "@t3tools/client-runtime/connection";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { type BoxDisk, makeBoxFileStore, plainFileName } from "./boxFileStore";

const headers = { authorization: "DPoP session", dpop: "proof" };
const signed = Effect.succeed(headers);
const file = {
  key: "photo",
  revision: "1",
  name: "photo.png",
  mimeType: "image/png",
  url: "https://chat.test/api/assets/signed/photo.png",
};

type Download = BoxDisk["download"];

/** A phone's storage in memory; each download is `load`, or a small file. */
function phone(initial: Record<string, number> = {}) {
  const files = new Map(Object.entries(initial));
  const requests: Array<{ readonly url: string; readonly headers: Record<string, string> }> = [];
  const loads: Array<Download> = [];
  let placed = 0;
  const disk: BoxDisk = {
    place: (name) => `cache/${++placed}/${name}`,
    download: async (url, to, options) => {
      requests.push({ url, headers: options.headers });
      const load = loads.shift();
      if (load) await load(url, to, options);
      else files.set(to, 10);
    },
    copy: async (from, to) => {
      const size = files.get(from);
      if (size === undefined) throw new Error("no such file");
      files.set(to, size);
    },
    size: (uri) => files.get(uri) ?? null,
    remove: (uri) => void files.delete(uri),
    clear: () => {
      for (const uri of files.keys()) if (uri.startsWith("cache/")) files.delete(uri);
    },
  };
  return { disk, files, requests, loads };
}

describe("makeBoxFileStore", () => {
  it.effect("loads a file with its headers once, and again when it changed or is gone", () => {
    const { disk, files, requests } = phone();
    return Effect.gen(function* () {
      const { service } = makeBoxFileStore(disk);
      const first = yield* service.keep(file, signed);
      expect(first).toBe("cache/1/photo.png");
      expect(requests).toEqual([{ url: file.url, headers }]);
      expect(yield* service.keep(file, Effect.die("not signed again"))).toBe(first);

      const changed = { ...file, revision: "2" };
      expect(yield* service.keep(changed, signed)).toBe("cache/2/photo.png");
      // The system may empty the cache while the app waits in the background.
      files.delete("cache/2/photo.png");
      expect(yield* service.keep(changed, signed)).toBe("cache/3/photo.png");
      expect(requests).toHaveLength(3);
    });
  });

  it.effect("loads a file again when nothing says whether it changed, keeping two copies", () => {
    const { disk, files } = phone();
    return Effect.gen(function* () {
      const { service } = makeBoxFileStore(disk);
      for (let load = 0; load < 4; load += 1) {
        yield* service.keep({ ...file, revision: undefined }, signed);
      }
      // A screen may still show the copy the last one replaced.
      expect([...files.keys()]).toEqual(["cache/3/photo.png", "cache/4/photo.png"]);
    });
  });

  it.effect("stops a file over the limit, and leaves nothing of one that failed", () => {
    const over = AwakeBoxFiles.AWAKE_BOX_FILE_MAX_BYTES + 1;
    const { disk, files, loads } = phone();
    loads.push(
      async (_url, to, options) => {
        files.set(to, 1);
        options.onSize(over);
        options.signal.throwIfAborted();
      },
      // Without a length, only the file itself tells.
      async (_url, to) => void files.set(to, over),
      async (_url, to) => {
        files.set(to, 1);
        throw new Error("response has status 403");
      },
    );
    return Effect.gen(function* () {
      const { service } = makeBoxFileStore(disk);
      for (let load = 0; load < 3; load += 1) {
        const error = yield* Effect.flip(service.keep(file, signed));
        expect(error._tag).toBe("AwakeBoxFileError");
        expect([...files.keys()]).toEqual([]);
      }
    });
  });

  it.effect("keeps a copy of an uploaded file, so its thread loads nothing", () => {
    const { disk, files, requests } = phone({ "documents/photo.png": 10 });
    return Effect.gen(function* () {
      const { service } = makeBoxFileStore(disk);
      yield* service.adopt(file, "documents/photo.png");
      files.delete("documents/photo.png");
      expect(yield* service.keep(file, signed)).toBe("cache/1/photo.png");
      expect(requests).toEqual([]);
    });
  });

  it.effect("drops every file at sign-out, also one still loading, and at the next launch", () => {
    const { disk, files, loads } = phone({ "cache/0/left.png": 10 });
    return Effect.gen(function* () {
      const store = makeBoxFileStore(disk);
      expect(files.size).toBe(0);
      yield* store.service.keep(file, signed);
      loads.push(async (_url, to) => {
        store.clear();
        files.set(to, 10);
      });
      yield* Effect.flip(store.service.keep({ ...file, key: "other" }, signed));
      expect(files.size).toBe(0);
    });
  });
});

describe("plainFileName", () => {
  it("keeps nothing of a box's name that an address or a folder reads its own way", () => {
    expect(plainFileName("photo one#1.png")).toBe("photo_one_1.png");
    expect(plainFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(plainFileName("résumé%2f.pdf")).toBe("r_sum_2f.pdf");
    expect(plainFileName("..")).toBe("file");
    expect(plainFileName(`${"a".repeat(300)}.mp4`)).toMatch(/^a{96}\.mp4$/);
  });
});
