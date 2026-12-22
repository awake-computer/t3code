// oxlint-disable effecttsgo/node-builtin-import -- The proxy file is a real one, as a host writes it.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as NodeDns from "node:dns";
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { vi } from "vite-plus/test";

import { PROXY_FILE_VARIABLE } from "../preview/BrowserProxyFile.ts";
import { publicProxy } from "./publicProxy.ts";

// Transparent egress has a box's resolver answer a public name with the proxy's own address.
const PROXIED_NAME = "proxied.example.test";
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeDnsPromises>();
  return {
    ...actual,
    lookup: (host: string, options: NodeDns.LookupOptions) =>
      host === PROXIED_NAME
        ? Promise.resolve([{ address: "10.43.0.10", family: 4 }])
        : actual.lookup(host, options),
  };
});

const connectThrough = (proxyPort: number, target: Buffer) =>
  Effect.callback<{ readonly code: number; readonly socket: NodeNet.Socket }>((resume) => {
    const socket = NodeNet.connect(proxyPort, "127.0.0.1", () => {
      socket.write(Buffer.from([5, 1, 0]));
      socket.write(Buffer.concat([Buffer.from([5, 1, 0]), target]));
    });
    // The proxy may reset a refused connection.
    socket.on("error", () => {});
    let received = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (received.length >= 12) resume(Effect.succeed({ code: received[3]!, socket }));
    });
    socket.on("close", () => resume(Effect.succeed({ code: received[3] ?? -1, socket })));
  });

const ipv4Target = (address: string, port: number) => {
  const target = Buffer.alloc(7);
  target[0] = 1;
  address.split(".").forEach((octet, index) => (target[1 + index] = Number(octet)));
  target.writeUInt16BE(port, 5);
  return target;
};

const ipv6Target = (address: string, port: number) => {
  const target = Buffer.alloc(19);
  target[0] = 4;
  const [head = "", tail = ""] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  groups.forEach((group, index) => target.writeUInt16BE(Number.parseInt(group, 16), 1 + index * 2));
  target.writeUInt16BE(port, 17);
  return target;
};

const domainTarget = (host: string, port: number) => {
  const name = Buffer.from(host, "latin1");
  const target = Buffer.alloc(4 + name.length);
  target[0] = 3;
  target[1] = name.length;
  name.copy(target, 2);
  target.writeUInt16BE(port, 2 + name.length);
  return target;
};

// A stand-in for a box's Egress Proxy. It answers each CONNECT with `status`, records the
// request's head, and echoes what follows a 200.
const standInProxy = (status: string) =>
  Effect.acquireRelease(
    Effect.callback<{
      readonly server: NodeNet.Server;
      readonly port: number;
      readonly requests: Array<string>;
      readonly sockets: Set<NodeNet.Socket>;
    }>((resume) => {
      const requests: Array<string> = [];
      const sockets = new Set<NodeNet.Socket>();
      const server = NodeNet.createServer((socket) => {
        sockets.add(socket);
        socket.on("error", () => {});
        let head = "";
        const onData = (chunk: Buffer) => {
          head += chunk.toString("latin1");
          const end = head.indexOf("\r\n\r\n");
          if (end === -1) return;
          socket.off("data", onData);
          requests.push(head.slice(0, end));
          socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
          if (status.startsWith("200 ")) socket.pipe(socket);
          else socket.end();
        };
        socket.on("data", onData);
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as NodeNet.AddressInfo;
        resume(Effect.succeed({ server, port: address.port, requests, sockets }));
      });
    }),
    ({ server, sockets }) =>
      Effect.callback<void>((resume) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resume(Effect.void));
      }),
  );

// A render's proxy, which reads this environment when it starts.
const proxyIn = (env: Readonly<Record<string, string>>) =>
  publicProxy.pipe(
    Effect.provideService(HostProcess.Environment, env),
    Effect.map(({ port }) => port),
  );

// Where a test keeps the file a host names its browser's own proxy in, gone with the test.
const proxyFileDirectory = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-proxy-file-test-"))),
  (directory) => Effect.sync(() => NodeFS.rmSync(directory, { recursive: true, force: true })),
);

const throughProxy = (proxyPort: number, extra: Readonly<Record<string, string>> = {}) =>
  proxyIn({
    HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`,
    NO_PROXY: "localhost,127.0.0.1",
    ...extra,
  });

const echoOf = (socket: NodeNet.Socket, text: string) =>
  Effect.callback<string>((resume) => {
    socket.once("data", (chunk) => resume(Effect.succeed(chunk.toString("latin1"))));
    socket.write(text);
  });

describe("publicProxy through the environment's proxy", () => {
  it.effect("reaches a name it can't resolve through HTTPS_PROXY, by name", () =>
    Effect.gen(function* () {
      const proxy = yield* standInProxy("200 Connection established");
      const port = yield* throughProxy(proxy.port);
      const { code, socket } = yield* connectThrough(
        port,
        domainTarget("pages.example.invalid", 443),
      );
      expect(code).toBe(0);
      expect(yield* echoOf(socket, "hello")).toBe("hello");
      socket.destroy();
      expect(proxy.requests).toEqual([
        "CONNECT pages.example.invalid:443 HTTP/1.1\r\nHost: pages.example.invalid:443",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("tunnels a name the box's resolver answers with the proxy's address, by name", () =>
    Effect.gen(function* () {
      const proxy = yield* standInProxy("200 Connection established");
      const port = yield* throughProxy(proxy.port);
      const { code, socket } = yield* connectThrough(port, domainTarget(PROXIED_NAME, 443));
      socket.destroy();
      expect(code).toBe(0);
      expect(proxy.requests).toEqual([
        `CONNECT ${PROXIED_NAME}:443 HTTP/1.1\r\nHost: ${PROXIED_NAME}:443`,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses what the proxy refuses", () =>
    Effect.gen(function* () {
      const proxy = yield* standInProxy("403 Forbidden");
      const port = yield* throughProxy(proxy.port);
      const { code, socket } = yield* connectThrough(
        port,
        domainTarget("pages.example.invalid", 443),
      );
      socket.destroy();
      expect(code).toBe(2);
      expect(proxy.requests).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("never sends a local target to the proxy", () =>
    Effect.gen(function* () {
      const proxy = yield* standInProxy("200 Connection established");
      const port = yield* throughProxy(proxy.port, { NO_PROXY: "" });
      for (const target of [
        ipv4Target("127.0.0.1", 80),
        ipv4Target("10.1.2.3", 80),
        ipv6Target("64:ff9b::a00:1", 80),
        domainTarget("localhost", 80),
        domainTarget("app.localhost", 80),
      ]) {
        const { code, socket } = yield* connectThrough(port, target);
        socket.destroy();
        expect(code).toBe(2);
      }
      expect(proxy.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("reaches NO_PROXY's hosts directly, as before", () =>
    Effect.gen(function* () {
      const proxy = yield* standInProxy("200 Connection established");
      const port = yield* throughProxy(proxy.port, { NO_PROXY: ".internal.invalid" });
      const { code, socket } = yield* connectThrough(
        port,
        domainTarget("api.internal.invalid", 443),
      );
      socket.destroy();
      expect(code).toBe(2);
      expect(proxy.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses every target when the proxy named isn't one it can use", () =>
    Effect.gen(function* () {
      const port = yield* proxyIn({ HTTPS_PROXY: "socks5://127.0.0.1:1" });
      const { code, socket } = yield* connectThrough(
        port,
        domainTarget("pages.example.invalid", 443),
      );
      socket.destroy();
      expect(code).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("reaches a name through the proxy the host's file names, in HTTPS_PROXY's place", () =>
    Effect.gen(function* () {
      const main = yield* standInProxy("200 Connection established");
      const own = yield* standInProxy("200 Connection established");
      const file = NodePath.join(yield* proxyFileDirectory, "proxy");
      NodeFS.writeFileSync(file, `http://127.0.0.1:${own.port}\n`);
      const port = yield* throughProxy(main.port, { [PROXY_FILE_VARIABLE]: file });
      const page = domainTarget("pages.example.invalid", 443);
      const { code, socket } = yield* connectThrough(port, page);
      expect(code).toBe(0);
      expect(yield* echoOf(socket, "hello")).toBe("hello");
      socket.destroy();
      expect(own.requests).toEqual([
        "CONNECT pages.example.invalid:443 HTTP/1.1\r\nHost: pages.example.invalid:443",
      ]);
      expect(main.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("follows the file from one render's proxy to the next, and keeps nothing of it", () =>
    Effect.gen(function* () {
      const main = yield* standInProxy("200 Connection established");
      const own = yield* standInProxy("200 Connection established");
      const next = yield* standInProxy("200 Connection established");
      const file = NodePath.join(yield* proxyFileDirectory, "proxy");
      const env = { HTTPS_PROXY: `http://127.0.0.1:${main.port}`, [PROXY_FILE_VARIABLE]: file };
      const page = domainTarget("pages.example.invalid", 443);
      // One render: its proxy starts, carries one tunnel, and closes with the render.
      const tunnels = Effect.gen(function* () {
        const port = yield* proxyIn(env);
        const { code, socket } = yield* connectThrough(port, page);
        socket.destroy();
        expect(code).toBe(0);
        return [main.requests.length, own.requests.length, next.requests.length];
      }).pipe(Effect.scoped);
      expect(yield* tunnels).toEqual([1, 0, 0]);
      NodeFS.writeFileSync(file, `http://127.0.0.1:${own.port}\n`);
      expect(yield* tunnels).toEqual([1, 1, 0]);
      NodeFS.writeFileSync(file, `http://127.0.0.1:${next.port}\n`);
      expect(yield* tunnels).toEqual([1, 1, 1]);
      NodeFS.writeFileSync(file, "\n");
      expect(yield* tunnels).toEqual([2, 1, 1]);
      NodeFS.rmSync(file);
      expect(yield* tunnels).toEqual([3, 1, 1]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes the file's proxy with no HTTPS_PROXY, and keeps local targets from it", () =>
    Effect.gen(function* () {
      const own = yield* standInProxy("200 Connection established");
      const file = NodePath.join(yield* proxyFileDirectory, "proxy");
      NodeFS.writeFileSync(file, `http://127.0.0.1:${own.port}\n`);
      const env = { NO_PROXY: ".internal.invalid", [PROXY_FILE_VARIABLE]: file };
      const port = yield* proxyIn(env);
      for (const target of [
        ipv4Target("127.0.0.1", 80),
        ipv4Target("10.1.2.3", 80),
        domainTarget("localhost", 80),
        domainTarget("app.localhost", 80),
        domainTarget("api.internal.invalid", 443),
      ]) {
        const { code, socket } = yield* connectThrough(port, target);
        socket.destroy();
        expect(code).toBe(2);
      }
      expect(own.requests).toEqual([]);
      const page = domainTarget("pages.example.invalid", 443);
      const { code, socket } = yield* connectThrough(port, page);
      socket.destroy();
      expect(code).toBe(0);
      expect(own.requests).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses every target when the file can't be read, and takes no other proxy", () =>
    Effect.gen(function* () {
      const main = yield* standInProxy("200 Connection established");
      // A directory in the file's place: unlike a mode, it stops root's read too.
      const directory = yield* proxyFileDirectory;
      const port = yield* throughProxy(main.port, { [PROXY_FILE_VARIABLE]: directory });
      const page = domainTarget("pages.example.invalid", 443);
      const { code, socket } = yield* connectThrough(port, page);
      socket.destroy();
      expect(code).toBe(1);
      expect(main.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses every target when the file's proxy isn't one it can use", () =>
    Effect.gen(function* () {
      const main = yield* standInProxy("200 Connection established");
      const file = NodePath.join(yield* proxyFileDirectory, "proxy");
      NodeFS.writeFileSync(file, "socks5://127.0.0.1:1\n");
      const port = yield* throughProxy(main.port, { [PROXY_FILE_VARIABLE]: file });
      const page = domainTarget("pages.example.invalid", 443);
      const { code, socket } = yield* connectThrough(port, page);
      socket.destroy();
      expect(code).toBe(1);
      expect(main.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );
});
