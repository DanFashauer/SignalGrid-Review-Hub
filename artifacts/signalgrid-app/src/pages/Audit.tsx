import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssuranceBadge } from "@/components/AssuranceBadge";
import { formatDate } from "@/lib/format";
import { getAuditV1, REVIEW_DEMO_BUILD } from "@/lib/v1";
import { chainAlert, chainBreak, chainGap } from "@/lib/auditChain";
import { ALL_EVENT_TYPES, auditEventTypes, filterAuditEvents } from "@/lib/auditFilter";
import { LiveRegion } from "@/components/LiveRegion";

/**
 * The tamper-evident audit ledger from `/v1/audit` — the record a regulated
 * pilot is bought on. The chain banner is the server RE-VERIFYING every digest
 * on this request, not a stored flag.
 */
export function Audit() {
  const { data, isLoading, error, isPaused } = useQuery({ queryKey: ["v1-audit"], queryFn: getAuditV1, refetchInterval: 30_000 });
  // Narrows the table only: the banner and the spoken message read `data`, the whole ledger.
  const [type, setType] = useState(ALL_EVENT_TYPES);
  const shown = filterAuditEvents(data?.events, type);
  const types = auditEventTypes(data?.events);
  // A refresh can drop the chosen type; without its item the choice would read blank.
  if (type !== ALL_EVENT_TYPES && !types.includes(type)) types.push(type);

  return (
    <div className="p-8 max-w-7xl mx-auto space-y-6">
      <LiveRegion
        // The newest event is spoken whatever the chain verdict: once the ledger is
        // truncated the alert repeats the same partial-verification warning on every
        // poll, so this message is the only channel a new event can change.
        message={data && !error ? `${data.chain.scope === "tenant" ? `${data.chain.length} events in this tenant's chain` : data.chain.scope === "global-ledger" ? `${data.chain.length} records in the global ledger (all tenants)` : "Chain length unverified"}, ${data.events.length} of this tenant's events shown, last shown ${data.events[data.events.length - 1]?.id ?? "none"}.${data.chain.valid && !data.chain.partial ? " Hash chain intact." : ""}` : ""}
        alert={
          error
            ? data
              ? "Audit ledger could not be re-read; chain unverified since the last read."
              : "Audit ledger could not be read; chain unverified."
            : data
              ? chainAlert(data.chain)
              : ""
        }
      />
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Audit</h1>
        <p className="text-muted-foreground mt-1 font-mono text-sm">
          TAMPER-EVIDENT LEDGER · /v1 CORE · {REVIEW_DEMO_BUILD ? "READ WITH THE DEMO AUDITOR KEY (audit:read)" : "NEEDS A TOKEN THAT MAY READ THE AUDIT LEDGER (audit:read)"} <AssuranceBadge />
        </p>
      </div>

      {/* The banner does not disappear on a failed read: an absent qualifier over an
          empty table is indistinguishable from a page that has not loaded yet, and
          an unread chain is UNVERIFIED, which is a state worth a banner of its own. */}
      {error && (
        <div className="border border-destructive bg-destructive/10 rounded p-4 font-mono text-sm flex items-center gap-3">
          <Badge variant="outline" className="font-mono uppercase border-transparent bg-status-deny">chain unverified</Badge>
          <span className="text-muted-foreground">
            audit read failed — no digest was recomputed on this request
            {data && chainBreak(data.chain) ? ` — last read found a break at ${chainBreak(data.chain)}` : ""}
          </span>
        </div>
      )}

      {data && !error && (
        <div
          className={`border rounded p-4 font-mono text-sm flex items-center gap-3 ${
            data.chain.valid && !data.chain.partial ? "border-border bg-card/50" : "border-destructive bg-destructive/10"
          }`}
        >
          <Badge
            variant="outline"
            className={`font-mono uppercase border-transparent ${data.chain.valid && !data.chain.partial ? "bg-status-allow" : "bg-status-deny"}`}
          >
            {!data.chain.valid ? (chainBreak(data.chain) ? "CHAIN BROKEN" : "CHAIN UNVERIFIED") : data.chain.partial ? "PARTIALLY VERIFIED" : "chain verified"}
          </Badge>
          <span className="text-muted-foreground">
            {data.chain.length} {data.chain.scope === "global-ledger" ? "global-ledger (all tenants) " : ""}events
            {isPaused ? " at the last read, not rechecked since; this browser may be offline" : ", every digest recomputed on this request"}
            {chainBreak(data.chain) ? ` — broken at ${chainBreak(data.chain)}` : data.chain.partial ? ` — ${chainGap(data.chain)}` : ""}
          </span>
        </div>
      )}

      <div className="flex items-center gap-3">
        <label htmlFor="audit-event-type" className="whitespace-nowrap text-sm font-medium">Event type</label>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger id="audit-event-type" className="w-[320px] max-w-full font-mono">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_EVENT_TYPES}>All event types</SelectItem>
            {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <Card className="border-border overflow-hidden">
        <Table>
          <TableHeader className="bg-card">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="w-[60px] font-mono text-xs">Seq</TableHead>
              <TableHead className="font-mono text-xs">Type</TableHead>
              <TableHead className="font-mono text-xs">Actor</TableHead>
              <TableHead className="font-mono text-xs">Summary</TableHead>
              <TableHead className="font-mono text-xs text-right">Recorded</TableHead>
              <TableHead className="font-mono text-xs text-right">Digest</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground">Loading...</TableCell>
              </TableRow>
            ) : error ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono text-sm">
                  {String(error instanceof Error ? error.message : error)}
                </TableCell>
              </TableRow>
            ) : !data ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">Audit ledger not read; chain unverified. This browser may be offline.</TableCell>
              </TableRow>
            ) : data?.events.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">No audit events recorded for this tenant yet.</TableCell>
              </TableRow>
            ) : data && shown.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">No events of this type.</TableCell>
              </TableRow>
            ) : (
              shown
                // Durable rows arrive in ledger order and have no tenant sequence.
                .reverse()
                .sort((a, b) => a.seq !== null && b.seq !== null ? b.seq - a.seq : 0)
                .map((e) => (
                  <TableRow key={e.id} className="border-border">
                    <TableCell className="font-mono text-xs text-muted-foreground" title={e.seq === null ? "Tenant sequence unavailable for this global-ledger record" : undefined}>{e.seq ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-mono text-xs">{e.type}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs break-all max-w-[140px]" title={e.actor}>{e.actor}</TableCell>
                    <TableCell className="font-mono text-xs break-words max-w-[380px]">{e.summary}</TableCell>
                    <TableCell className="font-mono text-xs text-right text-muted-foreground">{formatDate(e.recordedAt)}</TableCell>
                    <TableCell className="font-mono text-[10px] text-right text-muted-foreground truncate max-w-[120px]" title={e.digest}>
                      {e.digest.slice(0, 12)}…
                    </TableCell>
                  </TableRow>
                ))
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
