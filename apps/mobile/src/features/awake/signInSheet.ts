/**
 * Whether iOS ended the sign-in without opening its sheet. It does when the console's domain doesn't
 * vouch for this app, and reports it as it reports a member's Cancel: only its error, which names the
 * domain, and the speed tell them apart. Cancel takes the member two taps.
 */
export function sheetNeverOpened(ended: {
  readonly result: { readonly type: string; readonly error?: unknown };
  readonly host: string;
  readonly elapsedMs: number;
}): boolean {
  if (ended.result.type !== "cancel") return false;
  const { error } = ended.result;
  return ended.elapsedMs < 700 || (typeof error === "string" && error.includes(ended.host));
}
