import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";

/** React Native's WebSocket, which takes handshake headers as a third argument a browser's lacks. */
type ReactNativeWebSocket = new (
  url: string,
  protocols?: string | Array<string>,
  options?: { readonly headers: Readonly<Record<string, string>> },
) => globalThis.WebSocket;

/**
 * The global WebSocket, with handshake headers for a socket that has them, such as an Awake box's
 * credential (FDD-0074 §6.3). Effect's own global layer refuses any options object.
 */
export const makeReactNativeWebSocket =
  (WebSocket: ReactNativeWebSocket): Socket.WebSocketConstructor["Service"] =>
  (url, options) => {
    if (options === undefined || typeof options === "string" || Array.isArray(options)) {
      return new WebSocket(url, options);
    }
    return options.headers === undefined
      ? new WebSocket(url, options.protocols)
      : new WebSocket(url, options.protocols, { headers: options.headers });
  };

export const layerReactNativeWebSocket: Layer.Layer<Socket.WebSocketConstructor> = Layer.sync(
  Socket.WebSocketConstructor,
  () => makeReactNativeWebSocket(globalThis.WebSocket as unknown as ReactNativeWebSocket),
);
