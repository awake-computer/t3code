import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { msg } from "gt-react-native/testing";
import { expect, it } from "vite-plus/test";

// The translation library checks a message only when its screen renders, and throws, so a bad one
// takes the whole screen down. This builds each of Awake's messages as the library does.

type Node = { readonly type: string; readonly [key: string]: unknown };
const babel: { parseSync: (code: string, options: object) => Node } = NodeModule.createRequire(
  import.meta.url,
)("@babel/core");

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

function templates(node: Node): Node[] {
  const tag = node.tag as Node | undefined;
  const own =
    node.type === "TaggedTemplateExpression" && ["gt", "msg", "m"].includes(String(tag?.name));
  const children = Object.values(node).flat().filter(isNode).flatMap(templates);
  return own ? [node, ...children] : children;
}

/** Builds the message with each hole's source text as its value, as two sources are two values. */
function build(template: Node, code: string) {
  const { quasis, expressions } = template.quasi as { quasis: Node[]; expressions: Node[] };
  const text = quasis.map((quasi) => quasi.value as { cooked: string; raw: string });
  const strings = Object.assign(
    text.map(({ cooked }) => cooked),
    { raw: text.map(({ raw }) => raw) },
  );
  const holes = expressions.map((hole) =>
    Object.fromEntries(
      (hole.properties as Node[]).map((property) => {
        const value = property.value as { start: number; end: number };
        return [(property.key as Node).name, code.slice(value.start, value.end)];
      }),
    ),
  );
  return msg(strings, ...(holes as never[]));
}

const files = NodeFS.readdirSync(import.meta.dirname).filter(
  (name) => /\.tsx?$/.test(name) && !name.includes(".test."),
);

function messagesOf(code: string, filename: string) {
  const parsed = babel.parseSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    parserOpts: { plugins: ["typescript", "jsx"] },
  });
  return templates(parsed);
}

it("builds every message on Awake's screens", () => {
  let built = 0;
  for (const name of files) {
    const code = NodeFS.readFileSync(NodePath.join(import.meta.dirname, name), "utf8");
    for (const template of messagesOf(code, name)) {
      const { line } = (template.loc as { start: { line: number } }).start;
      expect(() => build(template, code), `${name}:${line}`).not.toThrow();
      built += 1;
    }
  }
  expect(built).toBeGreaterThan(10);
});

it("catches one placeholder given two values", () => {
  const code = 'gt`${{ product: "Awake" }} and ${{ product: "Another" }}`';
  const [template] = messagesOf(code, "example.tsx");
  expect(() => build(template!, code)).toThrow(/"product" is bound to different values/);
});
