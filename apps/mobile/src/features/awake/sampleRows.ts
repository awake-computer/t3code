import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { PreviewThread } from "@t3tools/client-runtime/thread-row-preview-threads";

import { awakeConfig } from "./appConfig";

type Sample = Pick<EnvironmentProject, "title" | "projectIcon">;

const monogram = (title: string, text: string): Sample => ({
  title,
  projectIcon: { kind: "monogram", text, color: "blue" },
});
const T3_CODE = monogram("t3code", "T3");

/** The project of Settings' sample thread row. T3 Code's own samples are its repository's. */
export const sampleProject = awakeConfig === null ? T3_CODE : monogram("payments-api", "PA");

export const sampleBranch = awakeConfig === null ? "t3/mobile-workflows" : "mobile-workflows";

/** Settings' sample threads, with this build's project and branches. */
export function awakeSamples(samples: ReadonlyArray<PreviewThread>): ReadonlyArray<PreviewThread> {
  if (awakeConfig === null) return samples;
  return samples.map((sample) => ({
    ...sample,
    thread: { ...sample.thread, branch: sample.thread.branch?.replace(/^t3\//, "") ?? null },
    project:
      sample.project.title === T3_CODE.title
        ? { ...sample.project, ...sampleProject }
        : sample.project,
  }));
}
