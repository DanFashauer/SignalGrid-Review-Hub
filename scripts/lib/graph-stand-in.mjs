// A stand-in for Microsoft Graph on this computer, so the server runs its real live read
// with sample people and devices. It answers the three GETs the posture connector makes.
// The check-in times are counted back from when it starts.
import http from "node:http";

/** One person and one device for each answer the walk asks for. */
export const SAMPLE = Object.fromEntries(["allow", "step_up", "restrict", "deny"].map((k) => [k, { person: `sample-user-${k}`, device: `sample-device-${k}` }]));
/** What sets each apart from the healthy one. */
const DIFFERS = {
  allow: {},
  step_up: { hoursSinceSync: 48 }, // last check-in too old to count as fresh
  restrict: { device: { complianceState: "noncompliant" } },
  deny: { user: { accountEnabled: false } },
};

/** `sample`: which person and device stand for which answer; the four above unless the caller has its own. */
export function graphData(now = Date.now(), sample = SAMPLE) {
  const users = [];
  const devices = [];
  for (const [k, { person, device }] of Object.entries(sample)) {
    const d = DIFFERS[k];
    users.push({ id: person, userPrincipalName: `${person}@stand-in.invalid`, accountEnabled: true, ...d.user });
    devices.push({
      id: device, userId: person, deviceName: device, operatingSystem: "iOS", osVersion: "18.2", isEncrypted: true, jailBroken: "False",
      managedDeviceOwnerType: "company", complianceState: "compliant", managementState: "managed", deviceRegistrationState: "registered",
      lastSyncDateTime: new Date(now - (d.hoursSinceSync ?? 0) * 3_600_000 - 60_000).toISOString(), ...d.device,
    });
  }
  return { "/users": users, "/deviceManagement/managedDevices": devices, "/identityProtection/riskyUsers": [] };
}

/** `asked` collects the paths served, so the walk can see that the server really read here. */
export async function startGraphStandIn({ token, data = graphData() }) {
  const asked = new Set();
  const server = http.createServer((req, res) => {
    const where = new URL(req.url, "http://localhost").pathname;
    const code = req.method !== "GET" ? 405 : req.headers.authorization !== `Bearer ${token}` ? 401 : data[where] ? 200 : 404;
    if (code === 200) asked.add(where);
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(code === 200 ? { value: data[where] } : {}));
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    stop: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
  };
}
