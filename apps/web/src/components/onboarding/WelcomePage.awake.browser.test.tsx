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
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  startProviderAuth: vi.fn(),
  otherCommand: vi.fn(),
}));

vi.mock(import("../../branding"), async (original) => ({
  ...(await original()),
  IS_AWAKE_BRAND: true,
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

/** A signed-out agent as a box's Chat reports it: installed, with no sign-in of T3 Code's own. */
function signedOut(id: string, displayName: string): ServerProvider {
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
    setup: { canAuthenticate: false, canInstall: false },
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
    settings: { providerInstances: {}, projectSettingsOverrides: {} },
  }).pipe(Atom.keepAlive);
  state.openTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.writeTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.otherCommand.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.startProviderAuth.mockReset();
}

async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (element) =>
      element.textContent?.trim() === label || element.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => button.click());
}

// The member signs in from their own browser: Codex with a device code, since `codex login` waits for
// a browser on the box, and no BROWSER in the terminal, so no CLI opens its page in the box's.
it.each([
  ["codex", "Codex", "codex login --device-auth"],
  ["claudeAgent", "Claude Code", "claude auth login"],
])("signs in to %s in a terminal, with the login a box can finish", async (id, name, command) => {
  setup([signedOut(id, name)]);
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage environmentId={EnvironmentId.make("box")} onDone={() => {}} />
    </RegistryContext.Provider>,
  );
  await click(`Set up ${name}`);
  await click("Open terminal");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  expect(state.writeTerminal.mock.calls[0]![0].input.data).toBe(command);
  expect(state.openTerminal.mock.calls[0]![0].input.env).toEqual({ BROWSER: "" });
  expect(state.startProviderAuth).not.toHaveBeenCalled();
});
