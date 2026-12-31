// Preloaded into the api-server by iphone-way.sh, so that the server of this run
// listens on loopback only. Any shape of listen() other than listen(port[, cb])
// is refused rather than guessed at.
import net from "node:net";

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, ...rest) {
  if (!Number.isInteger(Number(port)) || rest.some((a) => typeof a !== "function")) {
    throw new Error("iphone-way: unexpected listen() call; refusing to bind");
  }
  return listen.call(this, Number(port), "127.0.0.1", ...rest);
};

// Not left running if the script is killed outright.
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(1), 1000).unref();
