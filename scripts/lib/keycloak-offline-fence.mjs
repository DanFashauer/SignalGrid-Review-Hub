// The offline proof may replace fetch only with its in-memory fixtures.
// Any use of the original fetch or an actual socket fails the child, even if caught.
import { Socket } from "node:net";
let attempts = 0;
const deny = () => { attempts++; throw new Error("OFFLINE_KEYCLOAK_WIRE_REFUSED"); };
globalThis.fetch = async () => deny();
Socket.prototype.connect = deny;
process.on("exit", () => { if (attempts !== 0) process.exitCode = 1; });
