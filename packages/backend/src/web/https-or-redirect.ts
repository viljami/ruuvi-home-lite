import { createServer as createNetServer, type Server, type Socket } from "net";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "http";
import { createServer as createHttpsServer, type ServerOptions } from "https";

// One port for both: a TLS handshake goes to the HTTPS server, and a plain
// HTTP request is redirected to https:// on the default port. So :80, :443
// and :3000 can all point at the same container port.

const TLS_HANDSHAKE = 0x16;

export interface HttpsOrRedirect {
  server: Server; // listen() on this
  https: ReturnType<typeof createHttpsServer>; // attach WebSockets here
}

export function httpsOrRedirect(
  tls: ServerOptions,
  handler: RequestListener,
): HttpsOrRedirect {
  const https = createHttpsServer(tls, handler);
  const redirect = createHttpServer(redirectToHttps);
  const server = createNetServer((socket: Socket) => {
    socket.once("data", (first: Buffer) => {
      socket.pause();
      socket.unshift(first);
      const target = first[0] === TLS_HANDSHAKE ? https : redirect;
      target.emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
  return { server, https };
}

// `https://<host without port><path>`, permanently.
export function httpsLocation(req: IncomingMessage): string | null {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  if (!/^[A-Za-z0-9.\-[\]:]+$/.test(host)) return null;
  return `https://${host}${req.url ?? "/"}`;
}

function redirectToHttps(req: IncomingMessage, res: ServerResponse): void {
  const location = httpsLocation(req);
  if (!location) {
    res.writeHead(400).end();
    return;
  }
  res.writeHead(301, { Location: location }).end();
}
