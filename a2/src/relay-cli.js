// Session relay for Person 1B. The UI and microphone capture run elsewhere.
import { createRelayServer } from "./relay-server.js";

const relay = createRelayServer();
const host = process.env.RELAY_HOST ?? "127.0.0.1";
const port = Number(process.env.RELAY_PORT ?? 8788);
if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
  throw new Error("RELAY_PORT must be a valid TCP port");
}

const address = await relay.listen({ host, port });
console.log(`Person 1B relay listening on ${address.address}:${address.port}`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await relay.close();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
