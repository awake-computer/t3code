// T3's own services, which Awake's build has none of: a name for them would promise one.
const SERVICE = String.raw`(?! (?:Connect|Chat|Account|Tools)\b)`;
const SENTENCE_START = /(^|[.!?…]\s+)T3 thread/g;
const THREAD = /\bT3 (?=threads?\b)/g;
const WITH_ARTICLE = new RegExp(String.raw`\b([Aa]) T3(?: Code)?\b${SERVICE}`, "g");
const NAME = new RegExp(String.raw`\bT3(?: Code)?\b${SERVICE}`, "g");
const PRODUCT = /^T3(?: Code)?$/;

/** T3 Code's own words, naming Awake; a "T3 thread" is just a thread here. */
const renamed = (words: string) =>
  words
    .replace(SENTENCE_START, "$1Thread")
    .replace(THREAD, "")
    .replace(WITH_ARTICLE, "$1n Awake")
    .replace(NAME, "Awake");

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A message as Awake's build shows it. `values` are the strings put into it, such as a thread's
 * title: they stay as they are, except one that is the product's name.
 */
export function awakeWords(message: string, values: readonly string[] = []): string {
  if (!message.includes("T3")) return message;
  const kept = values
    .filter((value) => value.includes("T3") && !PRODUCT.test(value))
    .sort((a, b) => b.length - a.length);
  if (kept.length === 0) return renamed(message);
  // Splitting on a group keeps what it matched, at the odd places.
  return message
    .split(new RegExp(`(${kept.map(escaped).join("|")})`))
    .map((piece, index) => (index % 2 === 0 ? renamed(piece) : piece))
    .join("");
}
