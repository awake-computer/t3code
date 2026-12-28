import { mSource, msg, part, plural } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import * as Named from "./gtNamed";
import { awakeWords } from "./names";

describe("awakeWords", () => {
  it.each([
    ["Sent by T3 Code", "Sent by Awake"],
    [
      "This is T3 Code. Your agent’s response is ready.",
      "This is Awake. Your agent’s response is ready.",
    ],
    ["T3 Code’s memory total", "Awake’s memory total"],
    ["T3 Code tools", "Awake tools"],
    ["Searched T3 tools", "Searched Awake tools"],
    ["Open T3 to refresh", "Open Awake to refresh"],
    ["Runs a T3 Code server", "Runs an Awake server"],
    ["Created T3 threads", "Created threads"],
    ["Reading a T3 thread", "Reading a thread"],
    ["T3 threads", "Threads"],
    ["Starten Sie T3 Code auf diesem Gerät", "Starten Sie Awake auf diesem Gerät"],
  ])("says Awake in %j", (theirs, ours) => {
    expect(awakeWords(theirs)).toBe(ours);
  });

  it.each(["Sign in to T3 Connect", "Use the repository's t3.json", "MT3 Code", "Thread"])(
    "leaves %j",
    (words) => {
      expect(awakeWords(words)).toBe(words);
    },
  );

  it("leaves what the message was given, and says Awake around it", () => {
    expect(awakeWords("“Fix T3 Code login” is deleted from T3 Code.", ["Fix T3 Code login"])).toBe(
      "“Fix T3 Code login” is deleted from Awake.",
    );
    expect(awakeWords("Install T3 Code 0.1", ["T3 Code", "0.1"])).toBe("Install Awake 0.1");
  });
});

describe("GT in Awake's build", () => {
  const title = "Fix T3 Code login";

  it("renames a message's words and not its values", () => {
    const deleted = Named.msg`“${{ title }}” is deleted from T3 Code.`;
    expect(Named.mSource(deleted)).toBe("“Fix T3 Code login” is deleted from Awake.");
    // A package that made the message with GT itself is no different.
    expect(Named.mSource(msg`Update ${{ product: "T3 Code" }} on ${{ title }}`)).toBe(
      "Update Awake on Fix T3 Code login",
    );
  });

  it("renames in a plural, and leaves a value in one of its branches", () => {
    const count = 2;
    const message = Named.msg`${plural(
      { count },
      { one: "One T3 thread", other: part`T3 threads in ${{ title }}` },
    )}`;
    expect(Named.mSource(message)).toBe("Threads in Fix T3 Code login");
  });

  it("tells a message without values from a string of the member's", () => {
    expect(Named.mSource(Named.msg("Sent by T3 Code"))).toBe("Sent by Awake");
    expect(Named.mSource(Named.msg({ context: "a badge" })`Sent by T3 Code`)).toBe("Sent by Awake");
    expect(Named.mSource(title)).toBe(title);
  });

  it("does the same outside components", async () => {
    const gt = await Named.getGT();
    const m = await Named.getMessages();
    expect(gt`“${{ title }}” is deleted from T3 Code.`).toBe(
      "“Fix T3 Code login” is deleted from Awake.",
    );
    expect(gt({ context: "a badge" })`Sent by T3 Code`).toBe("Sent by Awake");
    expect(m(Named.msg("Sent by T3 Code"))).toBe("Sent by Awake");
  });

  it("leaves GT itself as it is, for T3 Code's own build", () => {
    expect(mSource(msg("Sent by T3 Code"))).toBe("Sent by T3 Code");
  });
});
