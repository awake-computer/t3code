import * as GTNative from "gt-react-native";

import { awakeWords } from "./names";

// What Awake's build imports as gt-react-native and gt-i18n (metro.awake.cjs): GT itself, with the
// messages it renders naming Awake. The catalogs stay T3 Code's, so each translation still matches.
export * from "gt-react-native";

type Render = (...args: readonly unknown[]) => unknown;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The strings put into a message: its values, by name or not, and those in a plural's branches. */
function stringsIn(value: unknown): readonly string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (!isRecord(value)) return [];
  // Only a helper, such as plural(), has a symbol. Its plain branches are the message's own words.
  if (Object.getOwnPropertySymbols(value).length > 0) {
    const branches = isRecord(value.branches) ? Object.values(value.branches) : [];
    return stringsIn([value.holes, branches.filter(isRecord)]);
  }
  return Object.values(value).filter((held) => typeof held === "string");
}

const named = (output: unknown, values: unknown) =>
  typeof output === "string" && output.includes("T3")
    ? awakeWords(output, stringsIn(values))
    : output;

// GT keeps one function per language, and React compares it, so each is wrapped once.
const wrapped = new WeakMap<object, unknown>();
function once<F extends object>(original: F, wrap: (original: Render) => Render): F {
  if (!wrapped.has(original)) wrapped.set(original, wrap(original as unknown as Render));
  return wrapped.get(original) as F;
}

/** gt`…`, and gt({ context })`…`, which returns the tag to call. */
const namedTag = (render: Render): Render => {
  return (first, ...holes) => {
    const output = render(first, ...holes);
    return typeof output === "function" ? namedTag(output as Render) : named(output, holes);
  };
};

// msg("…") returns the string it was given, so m() can't tell copy from a string of the member's.
const copy = new Set<string>();
const namedMsg = (make: Render): Render => {
  return (...args) => {
    const message = make(...args);
    if (typeof message === "function") return namedMsg(message as Render);
    if (typeof message === "string" && message.includes("T3")) copy.add(message);
    return message;
  };
};

const namedMessages = (render: Render): Render => {
  return (message, values) => {
    const output = render(message, values);
    if (typeof message === "string") return copy.has(message) ? named(output, []) : output;
    return isRecord(message) ? named(output, [message.values, values]) : output;
  };
};

export const msg = once(GTNative.msg, namedMsg);
export const mSource = once(GTNative.mSource, namedMessages);
export const useGT: typeof GTNative.useGT = () => once(GTNative.useGT(), namedTag);
export const useMessages: typeof GTNative.useMessages = () =>
  once(GTNative.useMessages(), namedMessages);
export const getGT: typeof GTNative.getGT = async () => once(await GTNative.getGT(), namedTag);
export const getMessages: typeof GTNative.getMessages = async () =>
  once(await GTNative.getMessages(), namedMessages);
