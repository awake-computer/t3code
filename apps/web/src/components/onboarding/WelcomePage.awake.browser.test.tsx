import { RegistryContext } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  session: null as unknown,
  providers: null as unknown,
  config: null as unknown,
  auth: null as unknown,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  startProviderAuth: vi.fn(),
  otherCommand: vi.fn(),
}));

vi.mock(import("../../branding"), async (original) => ({
  ...(await original()),
  IS_AWAKE_BRAND: true,
  APP_BASE_NAME: "Awake Chat",
}));
vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((runtime: never) => ({
      ...actual.createEnvironmentSessionAtoms(runtime),
      sessionStateAtom: () => state.session,
    })) as never,
  };
});
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentIdentities: (() => [{ environmentId: "box", label: "maya-chen" }]) as never,
  usePrimaryEnvironmentId: (() => "box") as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentProvidersIgnoringCheckedAtAtom: (() => state.providers) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => state.providers) as never,
      configValueAtom: (() => state.config) as never,
      providerAuthState: (() => state.auth) as never,
      startProviderAuth: "startProviderAuth" as never,
    },
  };
});
vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: "openTerminal",
      write: "writeTerminal",
    } as never,
  };
});
vi.mock(import("../ThreadTerminalDrawer"), async (original) => ({
  ...(await original()),
  TerminalViewport: () => <div />,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) =>
    command === "openTerminal" || command === "writeTerminal" || command === "startProviderAuth"
      ? state[command]
      : state.otherCommand) as never,
}));

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { WelcomePage } from "./WelcomePage";

/** A signed-out agent as a box's Chat reports it: installed, with no installer of T3 Code's. */
function signedOut(id: string, displayName: string, canAuthenticate: boolean): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    displayName,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "error",
    auth: { status: "unauthenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    setup: { canAuthenticate, canInstall: false },
  };
}

function setup(providers: ReadonlyArray<ServerProvider>) {
  const scopes = [
    AuthOrchestrationReadScope,
    AuthOrchestrationOperateScope,
    AuthProvidersManageScope,
    AuthTerminalOperateScope,
  ];
  state.session = Atom.make(AsyncResult.success({ authenticated: true, scopes })).pipe(
    Atom.keepAlive,
  );
  state.providers = Atom.make(providers).pipe(Atom.keepAlive);
  state.config = Atom.make({
    cwd: "/home/maya",
    environment: { platform: { os: "linux" } },
    keybindings: [],
    // What a box's managed policy says of its agents.
    managedPolicy: {
      organization: "Awake",
      lockedSettings: [],
      limits: {
        providers: {
          allowedDrivers: ["claudeAgent", "codex", "antigravity"],
          lockedInstanceFields: { codex: ["config.binaryPath", "config.setupMode", "environment"] },
        },
      },
    },
    // Antigravity is off until a computer turns it on, as a box does.
    settings: {
      providerInstances: Object.fromEntries(
        providers.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
      ),
      projectSettingsOverrides: {},
    },
  }).pipe(Atom.keepAlive);
  state.auth = Atom.make(AsyncResult.success(null)).pipe(Atom.keepAlive);
  state.openTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.writeTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.otherCommand.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.startProviderAuth.mockReset().mockReturnValue(new Promise(() => {}));
}

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (element) =>
      element.textContent?.trim() === label || element.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => button.click());
}

async function mountWelcome(providers: ReadonlyArray<ServerProvider>) {
  setup(providers);
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage environmentId={EnvironmentId.make("box")} onDone={() => {}} />
    </RegistryContext.Provider>,
  );
}
const pageText = () => document.body.textContent ?? "";

it.each([
  ["codex", "Codex"],
  ["claudeAgent", "Claude Code"],
])("signs in to %s on the page, for a member in their own browser", async (id, name) => {
  await using _screen = await mountWelcome([signedOut(id, name, true)]);
  expect(pageText()).toContain("Set up your agents. Sign in, paste a code.");
  await click(`Set up ${name}`);
  await vi.waitFor(() => expect(state.startProviderAuth).toHaveBeenCalledOnce());
  expect(state.startProviderAuth.mock.calls[0]![0].input).toMatchObject({ instanceId: id });
  expect(pageText()).toContain("Installed · 1.0.0");
  expect(state.openTerminal).not.toHaveBeenCalled();
});

// A terminal is still a way to sign in: Codex with a device code, since `codex login` waits for a
// browser on the box, and no BROWSER in it, so no CLI opens its page in the box's. Antigravity has
// no other, and a server that can't sign an agent in leaves it the same.
it.each([
  ["codex", "Codex", "codex login --device-auth"],
  ["claudeAgent", "Claude Code", "claude auth login"],
  ["antigravity", "Antigravity", "agy"],
])("signs in to %s in a terminal, with the login a box can finish", async (id, name, command) => {
  await using _screen = await mountWelcome([signedOut(id, name, false)]);
  await click(`Set up ${name}`);
  await click("Open terminal");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  expect(state.writeTerminal.mock.calls[0]![0].input.data).toBe(command);
  expect(state.openTerminal.mock.calls[0]![0].input.env).toEqual({ BROWSER: "" });
  expect(state.startProviderAuth).not.toHaveBeenCalled();
});

it("offers no more agents where the box's policy allows none", async () => {
  await using _screen = await mountWelcome([
    signedOut("claudeAgent", "Claude Code", true),
    signedOut("cursor", "Cursor", false),
  ]);
  expect(document.body.innerText).toContain("Claude Code");
  expect(document.body.innerText).not.toContain("Cursor");
  expect(document.body.innerText).not.toContain("Add more agents");
});

it("asks to read session history under Awake Chat's name, and offers no phone app", async () => {
  await using _screen = await mountWelcome([
    {
      ...signedOut("claudeAgent", "Claude Code", true),
      auth: { status: "authenticated" },
      status: "ready",
    },
  ]);
  expect(pageText()).toContain("Awake Chat can read your Claude Code session history");
  expect(pageText()).not.toContain("T3 Code");
  expect(pageText()).not.toContain("on your phone");
});
