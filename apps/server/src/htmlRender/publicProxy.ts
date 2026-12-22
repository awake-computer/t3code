import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";
import type * as NodeOS from "node:os";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import { proxyFromFile } from "../preview/BrowserProxyFile.ts";

const LOCAL_ADDRESSES = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  LOCAL_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
// Block IPv4-carrying IPv6 ranges that translators may route without checking.
for (const [network, prefix] of [
  ["::", 96],
  ["64:ff9b:1::", 48],
  ["2001::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  LOCAL_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

// Clash and Mihomo fake-IP DNS answers from here, inside the blocked 198.18.0.0/15.
const FAKE_IP = new NodeNet.BlockList();
FAKE_IP.addSubnet("198.18.0.0", 15, "ipv4");
const MAX_FAKE_IP_HOSTS = 3;

const NAT64 = new NodeNet.BlockList();
NAT64.addSubnet("64:ff9b::", 96, "ipv6");
const SIX_TO_FOUR = new NodeNet.BlockList();
SIX_TO_FOUR.addSubnet("2002::", 16, "ipv6");

const ipv6Groups = (address: string) => {
  const bare = address.split("%", 1)[0]!;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare);
  const text = dotted
    ? `${bare.slice(0, dotted.index)}${((+dotted[1]! << 8) | +dotted[2]!).toString(16)}:${((+dotted[3]! << 8) | +dotted[4]!).toString(16)}`
    : bare;
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(fill).fill("0"), ...right].map((group) =>
    Number.parseInt(group, 16),
  );
};

// Check the translated IPv4 too, while allowing public NAT64 targets on IPv6-only networks.
const embeddedIPv4 = (address: string) => {
  const at = NAT64.check(address, "ipv6") ? 6 : SIX_TO_FOUR.check(address, "ipv6") ? 1 : -1;
  if (at === -1) return undefined;
  const groups = ipv6Groups(address);
  const high = groups[at] ?? 0;
  const low = groups[at + 1] ?? 0;
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
};

const ownAddresses = (networkInterfaces: () => ReturnType<typeof NodeOS.networkInterfaces>) => {
  const own = new NodeNet.BlockList();
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (entry) own.addAddress(entry.address, entry.family === "IPv6" ? "ipv6" : "ipv4");
  }
  return own;
};

const isLocal = (
  address: string,
  family: number,
  networkInterfaces: () => ReturnType<typeof NodeOS.networkInterfaces>,
): boolean => {
  const type = family === 6 ? "ipv6" : "ipv4";
  if (
    LOCAL_ADDRESSES.check(address, type) ||
    ownAddresses(networkInterfaces).check(address, type)
  ) {
    return true;
  }
  const embedded = family === 6 ? embeddedIPv4(address) : undefined;
  return embedded !== undefined && isLocal(embedded, 4, networkInterfaces);
};

// Connect only to checked addresses to prevent DNS rebinding.
const publicAddresses = async (
  host: string,
  fakeIpHosts: Map<string, string>,
  networkInterfaces: () => ReturnType<typeof NodeOS.networkInterfaces>,
) => {
  const addresses = NodeNet.isIP(host)
    ? [{ address: host, family: NodeNet.isIP(host) }]
    : await NodeDnsPromises.lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (addresses.length === 0) return undefined;
  const local = addresses.some(({ address, family }) =>
    isLocal(address, family, networkInterfaces),
  );
  if (!local) return addresses;
  const fake =
    !NodeNet.isIP(host) &&
    addresses.every(({ address, family }) => family === 4 && FAKE_IP.check(address, "ipv4"));
  if (fake && fakeIpHosts.size < MAX_FAKE_IP_HOSTS && !fakeIpHosts.has(host)) {
    fakeIpHosts.set(host, addresses[0]!.address);
  }
  return undefined;
};

// Awake: a name the proxy is asked for by name is local only when it's localhost or under .localhost.
// This host's resolver isn't asked: a box's answers no public name, or, with transparent egress,
// answers each with the proxy's own address, so the proxy resolves the name, and its own lookups drop
// private answers to public names.
const isLocalName = (host: string) => {
  const name = host.toLowerCase().replace(/\.$/, "");
  return name === "localhost" || name.endsWith(".localhost");
};

/**
 * Awake: the HTTP proxy renders reach the internet through where a host has no direct way out, the
 * one the host's file names (BrowserProxyFile.ts) or else HTTPS_PROXY, and NO_PROXY's hosts, which
 * they reach directly, as before. `url` is null for a proxy this can't use, one named in another
 * form or in a file it can't read, so nothing goes around it.
 */
interface UpstreamProxy {
  readonly url: URL | null;
  readonly direct: ReadonlyArray<string>;
}

const proxyUrl = (named: string) => {
  try {
    const url = new URL(named.includes("://") ? named : `http://${named}`);
    return url.protocol === "http:" && url.hostname !== "" ? url : null;
  } catch {
    return null;
  }
};

// Null where the host's file can't be read or names no http:// URL: no other takes its place.
const namedProxy = (env: NodeJS.ProcessEnv) => {
  try {
    return proxyFromFile(env) ?? ((env.HTTPS_PROXY ?? env.https_proxy)?.trim() || undefined);
  } catch {
    return null;
  }
};

const upstreamProxy = (env: NodeJS.ProcessEnv): UpstreamProxy | undefined => {
  const named = namedProxy(env);
  if (named === undefined) return undefined;
  const direct = (env.NO_PROXY ?? env.no_proxy ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  if (named !== null && direct.includes("*")) return undefined;
  return { url: named === null ? null : proxyUrl(named), direct };
};

// A NO_PROXY entry: a host or an IP address, or a domain that covers its subdomains, with or without
// a leading `.` or `*.`, any of them with a port.
const noProxyEntry = (entry: string): { readonly host: string; readonly port?: number } => {
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry);
  if (bracketed) {
    return bracketed[2] === undefined
      ? { host: bracketed[1]! }
      : { host: bracketed[1]!, port: Number(bracketed[2]) };
  }
  if (NodeNet.isIPv6(entry)) return { host: entry };
  const at = /^(.*?)(?::(\d+))?$/.exec(entry);
  return at?.[2] === undefined ? { host: entry } : { host: at[1]!, port: Number(at[2]) };
};

const reachedDirectly = (direct: ReadonlyArray<string>, host: string, port: number) => {
  const name = host.toLowerCase().replace(/\.$/, "");
  return direct.some((entry) => {
    const rule = noProxyEntry(entry);
    if (rule.port !== undefined && rule.port !== port) return false;
    const domain = rule.host.replace(/^\*?\./, "");
    return name === domain || name.endsWith(`.${domain}`);
  });
};

const MAX_PROXY_HEAD_BYTES = 16 * 1024;

// The request that opens a tunnel to host:port through the proxy, with its credentials when it names any.
const connectRequest = (proxy: URL, host: string, port: number) => {
  const authority = NodeNet.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
  const credentials = proxy.username
    ? `Proxy-Authorization: Basic ${Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64")}\r\n`
    : "";
  return `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${credentials}\r\n`;
};

// SOCKS5 (RFC 1928) replies: success, refused by rule, host unreachable, command unsupported.
const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

const MAX_EARLY_BYTES = 64 * 1024;

const refuse = (client: NodeNet.Socket, code: number) => {
  client.end(reply(code), () => client.destroy());
};

const readRequest = (data: Buffer) => {
  if (data.length < 5) return "short" as const;
  if (data[0] !== 5 || data[2] !== 0) return undefined;
  const type = data[3];
  const end = type === 1 ? 10 : type === 3 ? 7 + data[4]! : type === 4 ? 22 : -1;
  if (end === -1) return undefined;
  if (data.length < end) return "short" as const;
  const host =
    type === 1
      ? [...data.subarray(4, 8)].join(".")
      : type === 3
        ? data.subarray(5, 5 + data[4]!).toString("latin1")
        : Array.from({ length: 8 }, (_, index) =>
            data.readUInt16BE(4 + index * 2).toString(16),
          ).join(":");
  return { command: data[1], host, port: data.readUInt16BE(end - 2), rest: data.subarray(end) };
};

/** Covers requests Chrome's Local Network Access misses, including speculation prefetches. */
export const publicProxy = Effect.gen(function* () {
  const networkInterfaces = yield* HostProcess.NetworkInterfaces;
  // Awake: read when each render's proxy starts, as the browser it serves is.
  const through = upstreamProxy(yield* HostProcess.Environment);
  return yield* Effect.acquireRelease(
    Effect.callback<
      {
        readonly server: NodeNet.Server;
        readonly sockets: Set<NodeNet.Socket>;
        readonly fakeIpHosts: ReadonlyMap<string, string>;
      },
      Error
    >((resume) => {
      const sockets = new Set<NodeNet.Socket>();
      const fakeIpHosts = new Map<string, string>();
      const track = (socket: NodeNet.Socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => socket.destroy());
        return socket;
      };
      const server = NodeNet.createServer((client) => {
        track(client);
        let data = Buffer.alloc(0);
        let greeted = false;
        const onData = (chunk: Buffer) => {
          data = Buffer.concat([data, chunk]);
          if (!greeted) {
            if (data.length < 2 || data.length < 2 + data[1]!) return;
            if (data[0] !== 5 || !data.subarray(2, 2 + data[1]!).includes(0)) {
              return void client.end(Buffer.from([5, 0xff]));
            }
            data = data.subarray(2 + data[1]!);
            greeted = true;
            client.write(Buffer.from([5, 0]));
          }
          const request = readRequest(data);
          if (request === "short") return;
          client.off("data", onData);
          if (request === undefined || request.command !== 1 || request.port === 0) {
            return refuse(client, 7);
          }
          const early: Array<Buffer> = [request.rest];
          let earlyBytes = request.rest.length;
          const holdEarly = (chunk: Buffer) => {
            earlyBytes += chunk.length;
            if (earlyBytes > MAX_EARLY_BYTES) return void client.destroy();
            early.push(chunk);
          };
          client.on("data", holdEarly);
          // Awake: through the host's proxy, by name, where it names one and NO_PROXY doesn't
          // list the host. Local targets are refused first, as for a direct connection.
          if (
            through !== undefined &&
            !reachedDirectly(through.direct, request.host, request.port)
          ) {
            const proxy = through.url;
            const family = NodeNet.isIP(request.host);
            client.off("data", holdEarly);
            if (
              family === 0
                ? isLocalName(request.host)
                : isLocal(request.host, family, networkInterfaces)
            ) {
              return refuse(client, 2);
            }
            if (proxy === null) return refuse(client, 1);
            client.pause();
            const upstream = track(
              NodeNet.connect({
                host: proxy.hostname.replace(/^\[(.*)\]$/, "$1"),
                port: Number(proxy.port) || 80,
              }),
            );
            const closeClient = () => client.destroy();
            upstream.once("connect", () =>
              upstream.write(connectRequest(proxy, request.host, request.port)),
            );
            let head = Buffer.alloc(0);
            const onHead = (chunk: Buffer) => {
              head = Buffer.concat([head, chunk]);
              const end = head.indexOf("\r\n\r\n");
              if (end === -1) {
                if (head.length > MAX_PROXY_HEAD_BYTES) upstream.destroy();
                return;
              }
              upstream.off("data", onHead);
              const status = /^HTTP\/1\.[01] (\d{3})/.exec(
                head.subarray(0, end).toString("latin1"),
              )?.[1];
              if (status !== "200") {
                upstream.off("close", closeClient);
                upstream.destroy();
                return refuse(client, status === "403" ? 2 : 4);
              }
              client.write(reply(0));
              const rest = head.subarray(end + 4);
              if (rest.length > 0) client.write(rest);
              for (const chunk of early) upstream.write(chunk);
              upstream.pipe(client);
              client.pipe(upstream);
            };
            upstream.on("data", onHead);
            upstream.on("close", closeClient);
            client.on("close", () => upstream.destroy());
            return;
          }
          void publicAddresses(request.host, fakeIpHosts, networkInterfaces).then((addresses) => {
            if (client.destroyed) return;
            client.off("data", holdEarly);
            if (addresses === undefined) return refuse(client, 2);
            client.pause();
            // Try all checked addresses so broken IPv6 routes do not block IPv4 access.
            const upstream = track(
              NodeNet.connect({
                host: request.host,
                port: request.port,
                autoSelectFamily: true,
                lookup: (_host, options, callback) =>
                  options.all
                    ? callback(null, addresses)
                    : callback(null, addresses[0]!.address, addresses[0]!.family),
              }),
            );
            upstream.once("connect", () => {
              client.write(reply(0));
              for (const chunk of early) upstream.write(chunk);
              upstream.pipe(client);
              client.pipe(upstream);
            });
            upstream.on("close", () => client.destroy());
            client.on("close", () => upstream.destroy());
          });
        };
        client.on("data", onData);
      });
      let listening = false;
      server.on("error", (error) => {
        if (!listening) resume(Effect.fail(error));
      });
      server.listen(0, "127.0.0.1", () => {
        listening = true;
        resume(Effect.succeed({ server, sockets, fakeIpHosts }));
      });
    }),
    ({ server, sockets }) =>
      Effect.callback<void>((resume) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resume(Effect.void));
      }),
  ).pipe(
    Effect.map(({ server, fakeIpHosts }) => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      return { port, fakeIpHosts };
    }),
  );
});
