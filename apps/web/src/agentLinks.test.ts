import { describe, expect, it, vi } from "vite-plus/test";

import { AGENT_LINK_QUESTION, confirmAgentLink } from "./agentLinks";
import { confirmDialogsFor } from "./confirmDialog";

const href = "https://example.com/release-notes";
const dialogs = confirmDialogsFor(globalThis.window);

/** Follows the link where there is a dialog to ask in, and answers its question. */
async function follow(answer: boolean) {
  const open = vi.fn();
  const unregister = dialogs.subscribe(() => {});
  const followed = confirmAgentLink(href, open);
  const question = dialogs.read();
  dialogs.respond(question, answer);
  const opened = await followed;
  unregister();
  return { open, opened, question };
}

describe("confirmAgentLink", () => {
  it("asks with the link in view, and opens it only on a yes", async () => {
    const yes = await follow(true);
    expect(yes.question).toMatchObject({
      status: "confirming",
      message: `${AGENT_LINK_QUESTION}\n\n${href}`,
    });
    expect(yes.opened).toBe(true);
    expect(yes.open).toHaveBeenCalledWith(href);

    const no = await follow(false);
    expect(no.opened).toBe(false);
    expect(no.open).not.toHaveBeenCalled();
  });

  it("leaves the link closed when there is no dialog to ask in", async () => {
    const open = vi.fn();
    expect(await confirmAgentLink(href, open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
