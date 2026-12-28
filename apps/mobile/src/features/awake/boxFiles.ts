import { Directory, File, Paths } from "expo-file-system";

import { downloadFileName } from "../../lib/attachmentDownload";
import { uuidv4 } from "../../lib/uuid";
import { makeBoxFileStore, plainFileName } from "./boxFileStore";

function remove(folder: Directory) {
  try {
    if (folder.exists) folder.delete();
  } catch (error) {
    console.warn("[awake] could not remove a box's file from the cache", error);
  }
}

/** The boxes' files the app shows, in the system's cache folder, which no backup takes. */
export function makeBoxFiles() {
  const root = new Directory(Paths.cache, "awake-box-files");
  return makeBoxFileStore({
    place: (name, mimeType) => {
      const folder = new Directory(root, uuidv4());
      folder.create({ intermediates: true, idempotent: true });
      return new File(folder, plainFileName(downloadFileName(name, mimeType))).uri;
    },
    download: async (url, to, { headers, signal, onSize }) => {
      await File.downloadFileAsync(url, new File(to), {
        headers,
        signal,
        // Native events carry Int64 counts, which arrive as BigInt despite the `number` type.
        onProgress: ({ bytesWritten, totalBytes }) =>
          onSize(Math.max(Number(bytesWritten), Number(totalBytes))),
      });
    },
    copy: async (from, to) => {
      await new File(from).copy(new File(to));
    },
    size: (uri) => {
      const file = new File(uri);
      return file.exists ? file.size : null;
    },
    remove: (uri) => remove(new File(uri).parentDirectory),
    clear: () => remove(root),
  });
}
