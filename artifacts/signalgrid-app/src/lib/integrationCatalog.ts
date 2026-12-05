// Pure logic of the integrations catalog page, lifted out of `pages/integrations/IntegrationList.tsx`
// so it loads under plain `node` (no bundler, no React, no `@/` alias, no value import from
// `@workspace/*`). Behaviour is unchanged from the component, defects included: the suspected ones
// are listed in issue #109 for the brain to fix afterwards, not here.

export type ExtendedIntegration = {
  id: string;
  vendor: string;
  product: string;
  category: string;
  signalTypes: string[];
  status: string;
  lastSync: string | null;
  signalsIngested24h: number;
  latencyMs: number;
  errorMessage?: string;
  description?: string;
  githubUrl?: string;
  apiDocsUrl?: string;
};

export const CATEGORY_ORDER = [
  "IGA / IDP",
  "MDM / UEM",
  "EDR / XDR",
  "SIEM",
  "Networking / SDN",
  "Firewall / SASE",
  "Physical Access (PACS)",
  "Security Keys / FIDO2",
  "Mobile Credentials",
  "IoT / Smart Building",
  "Cellular / eSIM",
  "Infrastructure Monitoring",
  "SOAR / Automation",
  "ITSM",
  "Disaster Recovery / BC",
  "GRC / Compliance",
];

export const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  "IGA / IDP": "Identity governance, administration, and authentication providers",
  "MDM / UEM": "Mobile device management and unified endpoint management",
  "EDR / XDR": "Endpoint detection, response, and extended detection & response",
  "SIEM": "Security information and event management platforms",
  "Networking / SDN": "Network infrastructure, SDN controllers, and access control",
  "Firewall / SASE": "Next-gen firewalls, SASE platforms, and SOAR orchestration",
  "Physical Access (PACS)": "Physical access control systems, biometrics, and badge credential platforms",
  "Security Keys / FIDO2": "Hardware security keys, passkeys, and phishing-resistant authenticators",
  "Mobile Credentials": "Apple Wallet, Google Wallet, and mobile badge credential platforms",
  "IoT / Smart Building": "Matter/CSA, building automation, and smart environment signal sources",
  "Cellular / eSIM": "Carrier IoT connectivity, eSIM management, and post-exit device reachability",
  "Infrastructure Monitoring": "Observability, metrics, and infrastructure health signal sources",
  "SOAR / Automation": "Security orchestration, event routing, and automated response platforms",
  "ITSM": "IT service management, incident response, and on-call platforms",
  "Disaster Recovery / BC": "Backup, replication, and business continuity resilience signal sources",
  "GRC / Compliance": "Governance, risk, compliance, and vulnerability management platforms — including DISA STIG, FedRAMP, and CMMC",
};

export const CATEGORY_OWNER_TEAM: Record<string, string> = {
  "IGA / IDP": "IAM",
  "MDM / UEM": "Endpoint Mgmt",
  "EDR / XDR": "SOC",
  "SIEM": "SOC",
  "Networking / SDN": "NetOps",
  "Firewall / SASE": "NetSecOps",
  "Physical Access (PACS)": "Physical Security",
  "Security Keys / FIDO2": "IAM",
  "Mobile Credentials": "IAM",
  "IoT / Smart Building": "Facilities",
  "Cellular / eSIM": "NetOps",
  "Infrastructure Monitoring": "SRE",
  "SOAR / Automation": "SOC",
  "ITSM": "IT Service Desk",
  "Disaster Recovery / BC": "Business Continuity",
  "GRC / Compliance": "GRC",
};

export const SIGNAL_TYPE_COLORS: Record<string, string> = {
  "identity": "text-teal-400 bg-teal-400/10 border-teal-400/20",
  "device-posture": "text-green-400 bg-green-400/10 border-green-400/20",
  "session-context": "text-purple-400 bg-purple-400/10 border-purple-400/20",
  "operational-signals": "text-amber-400 bg-amber-400/10 border-amber-400/20",
  "network-posture": "text-teal-400 bg-teal-400/10 border-teal-400/20",
  "physical-access": "text-orange-400 bg-orange-400/10 border-orange-400/20",
};

/** The card-grid filter: case-insensitive search over vendor, product and category, then the category tab. */
export function filterIntegrations(list: ExtendedIntegration[], search: string, activeCategory: string): ExtendedIntegration[] {
  return list.filter((i) => {
    const matchesSearch =
      !search ||
      i.vendor.toLowerCase().includes(search.toLowerCase()) ||
      i.product.toLowerCase().includes(search.toLowerCase()) ||
      i.category.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = activeCategory === "all" || i.category === activeCategory;
    return matchesSearch && matchesCategory;
  });
}

/** Group by `order`, in that order, omitting empty categories. */
export function groupByCategory(list: ExtendedIntegration[], order: string[] = CATEGORY_ORDER): Record<string, ExtendedIntegration[]> {
  const map: Record<string, ExtendedIntegration[]> = {};
  for (const cat of order) {
    const items = list.filter((i) => i.category === cat);
    if (items.length > 0) map[cat] = items;
  }
  return map;
}

/** Headline counts: how many integrations are marked connected and how many degraded. */
export function statusTotals(list: ExtendedIntegration[]): { totalConnected: number; totalDegraded: number } {
  return {
    totalConnected: list.filter((i) => i.status === "connected").length,
    totalDegraded: list.filter((i) => i.status === "degraded").length,
  };
}

export const SIGNAL_TYPE_FALLBACK_COLOR = "text-muted-foreground bg-muted/20 border-border";

/** The pill colour of a signal type, with the fallback for an unknown one. */
export const signalTypeColor = (st: string): string => SIGNAL_TYPE_COLORS[st] ?? SIGNAL_TYPE_FALLBACK_COLOR;

/** A latency over a second is shown amber. */
export const latencyClass = (latencyMs: number): string => (latencyMs > 1000 ? "text-amber-400" : "");
