// Pure logic of the integrations catalog page, lifted out of `pages/integrations/IntegrationList.tsx`
// so it loads under plain `node` (no bundler, no React, no `@/` alias, no value import from
// `@workspace/*`). Behaviour is unchanged from the component, defects included: the suspected ones
// are listed in issue #109 for the brain to fix afterwards, not here.
//
// `CATEGORY_DESCRIPTIONS` stays in the component: the claim inventory quotes its buyer-facing copy at a
// cited line in `IntegrationList.tsx`, and moving the text would take the quotation out of its file.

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

/**
 * A searched field as lower-case text. The list is a server response cast to `ExtendedIntegration` and
 * never checked, so vendor, product or category can arrive null, undefined, absent or of another type:
 * anything that is not a string reads as empty text, and the row then does not match on that field.
 */
const searchableText = (value: unknown): string => (typeof value === "string" ? value.toLowerCase() : "");

/**
 * The card-grid filter: case-insensitive search over vendor, product and category, then the category tab.
 * A vendor, product or category that is not a string gives no match on that field and never throws.
 */
export function filterIntegrations(list: ExtendedIntegration[], search: string, activeCategory: string): ExtendedIntegration[] {
  return list.filter((i) => {
    const matchesSearch =
      !search ||
      searchableText(i.vendor).includes(search.toLowerCase()) ||
      searchableText(i.product).includes(search.toLowerCase()) ||
      searchableText(i.category).includes(search.toLowerCase());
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

/**
 * The pill colour of a signal type, with the fallback for an unknown one. Only the own entries of
 * `SIGNAL_TYPE_COLORS` count: a plain index read also reaches `Object.prototype`, so an inherited name
 * such as "constructor" or "toString" would otherwise return a function rather than a colour class.
 */
export const signalTypeColor = (st: string): string => {
  if (!Object.hasOwn(SIGNAL_TYPE_COLORS, st)) return SIGNAL_TYPE_FALLBACK_COLOR;
  return SIGNAL_TYPE_COLORS[st] ?? SIGNAL_TYPE_FALLBACK_COLOR;
};

/** A latency over a second is shown amber. */
export const latencyClass = (latencyMs: number): string => (latencyMs > 1000 ? "text-amber-400" : "");
