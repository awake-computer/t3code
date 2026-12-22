import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { OpenRouterSignIn } from "./OpenRouterSignIn";

vi.mock(import("../../branding"), async (original) => ({
  ...(await original()),
  IS_AWAKE_BRAND: true,
}));

const target = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("box"),
  label: "maya-chen",
  httpBaseUrl: "https://chat-box.example.test",
  wsBaseUrl: "wss://chat-box.example.test",
});
const prepared = { ...target, target, socketUrl: target.wsBaseUrl, httpAuthorization: null };

it("asks for OpenRouter's code in Awake's build, since a box's page can't be returned to", async () => {
  const starts: unknown[] = [];
  const codes: unknown[] = [];
  using _tab = vi
    .spyOn(window, "open")
    .mockReturnValue({ document: document.implementation.createHTMLDocument() } as Window);
  using _network = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/api/voice/cloud/openrouter/sign-in") {
      starts.push(await request.json());
      return Response.json({ authorizationUrl: "https://openrouter.ai/auth", state: "test-state" });
    }
    if (pathname !== "/api/voice/cloud/openrouter/sign-in/code")
      return new Response(null, { status: 404 });
    codes.push(await request.json());
    return new Response(null, { status: 204 });
  });
  const onSignedIn = vi.fn();
  await using screen = await render(
    <OpenRouterSignIn prepared={prepared} onSignedIn={onSignedIn} />,
  );

  await screen.getByRole("button", { name: "Sign in with OpenRouter" }).click();
  await screen.getByLabelText("Code from OpenRouter").fill("test-code");
  await screen.getByRole("button", { name: "Finish" }).click();

  await expect.poll(() => onSignedIn.mock.calls.length).toBe(1);
  expect(starts).toEqual([{ callbackUrl: null }]);
  expect(codes).toEqual([{ state: "test-state", code: "test-code" }]);
});
