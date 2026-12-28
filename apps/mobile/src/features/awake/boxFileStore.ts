import { AwakeBoxFiles } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";

/** What the store asks of the phone's storage and network. Each file is its `file:` address. */
export interface BoxDisk {
  /** A new file's address, in a folder of its own, so two files of one name never meet. */
  readonly place: (name: string, mimeType: string | undefined) => string;
  readonly download: (
    url: string,
    to: string,
    options: {
      readonly headers: Record<string, string>;
      readonly signal: AbortSignal;
      /** Told the most the file is known to hold so far, in bytes. */
      readonly onSize: (bytes: number) => void;
    },
  ) => Promise<void>;
  readonly copy: (from: string, to: string) => Promise<void>;
  /** The file's bytes, or null when there's no such file. */
  readonly size: (uri: string) => number | null;
  /** Removes a file `place` named, with its folder. */
  readonly remove: (uri: string) => void;
  /** Removes every file. */
  readonly clear: () => void;
}

/** One file of a box on this phone, and the copy it replaced, which a screen may still show. */
interface Held {
  readonly uri: string;
  readonly revision: string | undefined;
  readonly replaced: string | undefined;
}

/** The box names its files. This keeps only what an address and every viewer take as it is. */
export function plainFileName(name: string): string {
  return (
    name
      .replace(/[^\w.-]+/g, "_")
      .replace(/^\.+/, "")
      .slice(-100) || "file"
  );
}

/**
 * The boxes' files the app shows, in the phone's cache (FDD-0074 §6.4). They last until the app
 * starts again or the member signs out: the box keeps the files, and this phone only a copy.
 */
export function makeBoxFileStore(disk: BoxDisk) {
  const held = new Map<string, Held>();
  // Counts the clears, so a download that outlives one leaves no file behind.
  let cleared = 0;

  const clear = () => {
    cleared += 1;
    held.clear();
    disk.clear();
  };

  /** Fills a new file and holds it under its key, or leaves nothing. */
  const store = async (
    entry: Omit<AwakeBoxFiles.AwakeBoxFile, "url">,
    fill: (uri: string) => Promise<void>,
  ) => {
    const during = cleared;
    const uri = disk.place(entry.name, entry.mimeType);
    try {
      await fill(uri);
      if (during !== cleared) throw new Error("The box's files were cleared.");
    } catch (error) {
      disk.remove(uri);
      throw error;
    }
    const last = held.get(entry.key);
    if (last?.replaced !== undefined) disk.remove(last.replaced);
    held.set(entry.key, { uri, revision: entry.revision, replaced: last?.uri });
    return uri;
  };

  const download = (
    entry: AwakeBoxFiles.AwakeBoxFile,
    headers: Record<string, string>,
    signal: AbortSignal,
  ) =>
    store(entry, async (uri) => {
      const abort = new AbortController();
      const stop = () => abort.abort();
      if (signal.aborted) stop();
      signal.addEventListener("abort", stop);
      try {
        await disk.download(entry.url, uri, {
          headers,
          signal: abort.signal,
          onSize: (bytes) => {
            if (bytes > AwakeBoxFiles.AWAKE_BOX_FILE_MAX_BYTES) stop();
          },
        });
      } finally {
        signal.removeEventListener("abort", stop);
      }
      if ((disk.size(uri) ?? 0) > AwakeBoxFiles.AWAKE_BOX_FILE_MAX_BYTES) {
        throw new Error("The box's file is larger than the app keeps.");
      }
    });

  const catchError = (cause: unknown) => new AwakeBoxFiles.AwakeBoxFileError({ cause });

  // What an earlier run left is of no use: nothing in this one knows what each file is.
  clear();

  return {
    clear,
    service: AwakeBoxFiles.AwakeBoxFiles.of({
      keep: Effect.fn("AwakeBoxFiles.keep")(function* (entry, headers) {
        const last = held.get(entry.key);
        if (
          last !== undefined &&
          entry.revision !== undefined &&
          last.revision === entry.revision &&
          disk.size(last.uri) !== null
        ) {
          return last.uri;
        }
        const signed = yield* headers;
        return yield* Effect.tryPromise({
          try: (signal) => download(entry, { ...signed }, signal),
          catch: catchError,
        });
      }),
      adopt: Effect.fn("AwakeBoxFiles.adopt")(function* (entry, from) {
        yield* Effect.tryPromise({
          try: () => store(entry, (uri) => disk.copy(from, uri)),
          catch: catchError,
        });
      }),
    }),
  };
}
