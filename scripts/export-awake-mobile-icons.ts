// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A build-time asset script, run by hand, outside any Effect runtime.
// Draws Awake Mobile's icons (FDD-0074 §5.2) from Awake's mark, assets/awake/awake-mark.svg: a window
// of Awake's accent with the sun rising at its foot under the horizon's bar. Run it after the mark
// changes: `node scripts/export-awake-mobile-icons.ts`, then commit apps/mobile/assets/awake/.
// `--check` fails when a committed icon differs from what the mark draws.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import sharp from "sharp";

const ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../..");
const OUT = NodePath.join(ROOT, "apps/mobile/assets/awake");

// The mark's geometry, in its own 100-unit box (assets/awake/awake-mark.svg).
const ACCENT = "#834a2b";
const HORIZON = "#fff7ee";
const DAWN = `<linearGradient id="dawn" x1="0.281" y1="-0.103" x2="0.719" y2="1.103"><stop offset="0" stop-color="#f1c9a3"/><stop offset="0.6" stop-color="#d9946a"/><stop offset="1" stop-color="#c27a50"/></linearGradient>`;
const sun = (fill: string) => `<circle cx="50" cy="91" r="32" fill="${fill}"/>`;
const bar = (fill: string, opacity = 0.9) =>
  `<rect x="18" y="66" width="64" height="7" rx="3.5" fill="${fill}" fill-opacity="${opacity}"/>`;

/** The mark at full bleed, square: iOS and the stores round its corners themselves. */
const fullBleed = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${DAWN}<clipPath id="w"><rect width="100" height="100"/></clipPath></defs><g clip-path="url(#w)"><rect width="100" height="100" fill="${ACCENT}"/>${sun("url(#dawn)")}${bar(HORIZON)}</g></svg>`;

/**
 * An adaptive icon's layer: Android shows its middle 72 of 108 dp, so the mark's window fills that
 * middle exactly, its foot the edge of what any launcher's mask shows. The background is the accent.
 */
const adaptiveLayer = (sunFill: string, barFill: string, barOpacity: number, defs = "") => {
  const scale = 72 / 108;
  const offset = (100 - 100 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>${defs}<clipPath id="w"><rect width="100" height="100"/></clipPath></defs><g transform="translate(${offset} ${offset}) scale(${scale})"><g clip-path="url(#w)">${sun(sunFill)}${bar(barFill, barOpacity)}</g></g></svg>`;
};

/**
 * The adaptive icon's monochrome layer, which Android tints in one color: the horizon stands apart
 * from the sun by a gap, since one color can't tell them apart where they overlap.
 */
const monochromeLayer = () => {
  const scale = 72 / 108;
  const offset = (100 - 100 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="w"><rect width="100" height="100"/></clipPath><mask id="gap"><rect width="100" height="100" fill="#fff"/><rect x="14" y="62" width="72" height="15" rx="7.5" fill="#000"/></mask></defs><g transform="translate(${offset} ${offset}) scale(${scale})"><g clip-path="url(#w)"><g mask="url(#gap)">${sun("#fff")}</g>${bar("#fff", 1)}</g></g></svg>`;
};

/** Android's notification icon: the sun and the horizon in white, on nothing. */
const silhouette = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="w"><rect x="6" y="6" width="88" height="88"/></clipPath><mask id="m"><rect width="100" height="100" fill="#fff"/><rect x="10" y="50" width="80" height="24" rx="8" fill="#000"/></mask></defs><g clip-path="url(#w)"><circle cx="50" cy="94" r="36" fill="#fff" mask="url(#m)"/><rect x="14" y="62" width="72" height="8" rx="4" fill="#fff"/></g></svg>`;

/** The splash's mark: the window with its rounded corners, as the mark draws it. */
const rounded = () =>
  NodeFS.readFileSync(NodePath.join(ROOT, "assets/awake/awake-mark.svg"), "utf8");

const ICONS: ReadonlyArray<{
  readonly file: string;
  readonly size: number;
  readonly svg: () => string;
  readonly opaque?: boolean;
}> = [
  { file: "ios-icon-1024.png", size: 1024, svg: fullBleed, opaque: true },
  {
    file: "android-icon-foreground.png",
    size: 1024,
    svg: () => adaptiveLayer("url(#dawn)", HORIZON, 0.9, DAWN),
  },
  { file: "android-icon-monochrome.png", size: 1024, svg: monochromeLayer },
  { file: "android-notification-icon.png", size: 96, svg: silhouette },
  { file: "splash-mark.png", size: 512, svg: rounded },
];

async function render(icon: (typeof ICONS)[number]): Promise<Buffer> {
  const image = sharp(Buffer.from(icon.svg()), { density: 72 * (icon.size / 100) }).resize(
    icon.size,
    icon.size,
  );
  return (icon.opaque ? image.flatten({ background: ACCENT }).removeAlpha() : image)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const check = process.argv.includes("--check");
NodeFS.mkdirSync(OUT, { recursive: true });
let stale = 0;
for (const icon of ICONS) {
  const png = await render(icon);
  const path = NodePath.join(OUT, icon.file);
  if (check) {
    const committed = NodeFS.existsSync(path) ? NodeFS.readFileSync(path) : null;
    if (committed === null || !committed.equals(png)) {
      stale += 1;
      console.error(`${NodePath.relative(ROOT, path)} isn't what the mark draws.`);
    }
    continue;
  }
  NodeFS.writeFileSync(path, png);
  console.log(`${NodePath.relative(ROOT, path)} ${icon.size}×${icon.size}`);
}
if (stale > 0) process.exit(1);
