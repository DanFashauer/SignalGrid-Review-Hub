import type { SIEMAdapter, SIEMEventRequest, SIEMEventResponse } from '../adapters/types';
import { resolveEmission, EMIT_SUPPRESSED, type EmissionCredential } from '../adapters/emit-gate';
import { isRedirectStatus, redirectRefusal } from '../adapters/redirect';
import { validateWebhookUrl } from '../adapters/url-guard';
import { parseObservedInstant } from '@workspace/signalgrid-core';

/**
 * Splunk HEC (HTTP Event Collector) Adapter Configuration
 */
export interface SplunkConfig {
  /** Splunk HEC endpoint URL */
  hecUrl: string;
  /** HEC token */
  hecToken: string;
  /** Index to send events to */
  index?: string;
  /** Source field for events */
  source?: string;
  /** Source type for events */
  sourcetype?: string;
  /** Skip SSL certificate verification (dev only) */
  insecure?: boolean;
  /** Timeout for requests in ms */
  timeout?: number;
}

/**
 * Splunk SIEM Adapter
 * 
 * Sends security events to Splunk via HTTP Event Collector (HEC)
 */
export class SplunkAdapter implements SIEMAdapter {
  readonly name = 'splunk';
  readonly vendor = 'Splunk';
  readonly config: Required<SplunkConfig>;

  constructor(config: SplunkConfig) {
    this.config = {
      hecUrl: config.hecUrl.replace(/\/$/, ''),
      hecToken: config.hecToken,
      index: config.index || 'main',
      source: config.source || 'enterprise_shell',
      sourcetype: config.sourcetype || 'enterprise_shell:event',
      insecure: config.insecure || false,
      timeout: config.timeout || 30000,
    };
  }

  /** The credential this adapter holds, named so the gate's refusal names it back.
   *  Passed at every resolveEmission() site in this class — see adapters/emit-gate.ts. */
  private emissionCredential(): EmissionCredential {
    return { name: 'Splunk hecToken', value: this.config.hecToken };
  }

  /**
   * Send a single event to Splunk
   */
  async sendEvent(event: SIEMEventRequest): Promise<SIEMEventResponse> {
    // Gate first: dev/alpha never emit outbound. See ../adapters/emit-gate.ts.
    const emission = resolveEmission(process.env, this.emissionCredential());
    if (emission.mode === 'suppressed') {
      return {
        eventId: `suppressed-${Date.now()}`,
        status: EMIT_SUPPRESSED,
        // The reason, carried onto the response. `SIEMEventResponse.reason` is
        // documented as present on every non-'sent' status the adapter decided, and it
        // was set on none of the suppressed branches: a caller saw status 'suppressed'
        // with nothing saying whether the tier, the flag or a missing credential
        // withheld it — the same "nothing was sent" / "nothing to send" ambiguity the
        // gate's own refusal text exists to remove.
        reason: emission.reason,
        receivedAt: new Date().toISOString(),
      };
    }

    // THE COLLECTOR IS VALIDATED, and it was not. `hecUrl` is the whole destination
    // — this adapter appends only the fixed `/services/collector` path — and nothing
    // looked at it. REPRODUCED 2026-09-02 against a real socket: `hecUrl` of
    // `http://127.0.0.1:<port>` at prod + SIGNALGRID_LIVE_INTEGRATIONS=true POSTed the
    // entire event, with the HEC token in the `Authorization` header, to loopback and
    // this method returned status 'sent'. The guard already existed in
    // ../adapters/url-guard.ts and two of its callers simply had not been written.
    //
    // RETURNED, NOT THROWN, deliberately: this is a POLICY refusal — nothing left the
    // process — which is the same kind as the emit-gate suppression above and returns
    // the same way. Transport failures below still throw, because those are outcomes
    // of an attempt that was made.
    const targetCheck = validateWebhookUrl(this.config.hecUrl, { live: true });
    if (!targetCheck.valid) {
      return {
        eventId: event.correlationId || 'target-refused',
        status: 'failed',
        reason: targetCheck.error,
        receivedAt: new Date().toISOString(),
      };
    }

    // The event's own time, or a refusal — see SplunkAdapter.buildEventPayload. Returned, not thrown: nothing left the process.
    const built = SplunkAdapter.buildEventPayload(event, this.config);
    if (!built.ok) {
      return {
        eventId: event.correlationId || 'event-refused',
        status: 'failed',
        reason: built.reason,
        receivedAt: new Date().toISOString(),
      };
    }
    const payload = built.payload;

    const response = await fetch(`${this.config.hecUrl}/services/collector`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Splunk ${this.config.hecToken}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.config.timeout),
      // Never followed — see ../adapters/redirect.ts. The default `follow` handed the
      // second hop to whatever the vendor's `Location` header named, unvalidated.
      redirect: 'manual',
    });

    // A 3xx IS A REFUSAL, NAMED — decided before any other status test so it can
    // never fall through to a generic "API error" or a retry. Permanent by
    // construction: no retry re-routes a configured host.
    if (isRedirectStatus(response.status)) {
      throw new Error(redirectRefusal(response.status, response.headers.get('location')));
    }

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Splunk HEC error: ${response.status} - ${error}`);
    }

    const data = await response.json() as {
      code: number;
      text: string;
    };

    if (data.code !== 0) {
      throw new Error(`Splunk HEC error: ${data.text}`);
    }

    return {
      eventId: `${event.type}-${event.timestamp}`,
      status: 'sent',
      receivedAt: new Date().toISOString(),
    };
  }

  /**
   * Send multiple events (batch)
   */
  async sendEvents(events: SIEMEventRequest[]): Promise<SIEMEventResponse[]> {
    const results: SIEMEventResponse[] = [];
    
    for (const event of events) {
      const result = await this.sendEvent(event);
      results.push(result);
    }

    return results;
  }

  /**
   * Health check - verify Splunk connectivity
   */
  async healthCheck(): Promise<boolean> {
    // GATED. A health check is still a live call — see check-ungated-fetch.mjs.
    const emission = resolveEmission(process.env, this.emissionCredential());
    if (emission.mode !== "live") return false;

    // The same target guard as sendEvent(). A health check that resolves and connects
    // to an internal address is the SSRF, not a rehearsal of it.
    if (!validateWebhookUrl(this.config.hecUrl, { live: true }).valid) return false;

    try {
      // Try to get server info
      const url = new URL('/services/server/info', this.config.hecUrl);
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'Authorization': `Splunk ${this.config.hecToken}`,
        },
        signal: AbortSignal.timeout(this.config.timeout),
        // Never followed — see ../adapters/redirect.ts. The default `follow` handed the
        // second hop to whatever the vendor's `Location` header named, unvalidated.
        redirect: 'manual',
      });
      
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Build HEC event payload — the CLOSED set of fields this adapter sends.
   *
   * The five sub-objects below were whole-object copies (`actor: event.actor`), so
   * anything ever added to `SIEMEventRequest.actor` / `.device` / `.session` /
   * `.location`, or to an evidence element, would have started reaching a
   * customer's Splunk index the day the type was widened — with no edit here and
   * no review. They are copied FIELD BY FIELD now; adding a field is a deliberate
   * act in this file.
   *
   * THE ONE OPEN SLOT is `customFields`, open BY DECLARATION: it is
   * `Record<string, unknown>` on the request type, the caller's own escape hatch.
   * `evidence[].data` is the second declared-open map, nested inside a closed
   * element shape. Both are named in ../adapters/payload-fields.ts and in
   * docs/DATA_RETENTION_AND_PERSONAL_DATA.md.
   */
  static buildEventPayload(event: SIEMEventRequest, config: SplunkHecEventConfig): HecEventResult {
    // NO WALL-CLOCK FALLBACK. The event time is the event's own `timestamp`; a missing or unparseable one is a
    // refusal, never "now" (a retry or replay would otherwise re-stamp the record) and never a NaN `time`.
    if (typeof event.timestamp !== 'string' || event.timestamp === '') {
      return { ok: false, reason: 'HEC_EVENT_TIMESTAMP_MISSING' };
    }
    const ms = parseObservedInstant(event.timestamp);
    if (!Number.isFinite(ms)) return { ok: false, reason: 'HEC_EVENT_TIMESTAMP_UNPARSEABLE' };
    const payload: Record<string, unknown> = {
      time: Math.floor(ms / 1000),
      host: event.device?.deviceId || 'unknown',
      index: config.index,
      source: config.source,
      sourcetype: config.sourcetype,
      event: {
        // Event metadata
        type: event.type,
        severity: event.severity,
        timestamp: event.timestamp,

        // Correlation IDs
        caseId: event.caseId,
        requestId: event.requestId,
        correlationId: event.correlationId,

        // Actor — named fields only
        actor: event.actor
          ? {
              userId: event.actor.userId,
              badgeUid: event.actor.badgeUid,
              email: event.actor.email,
              name: event.actor.name,
            }
          : undefined,

        // Device — named fields only
        device: event.device
          ? {
              deviceId: event.device.deviceId,
              platform: event.device.platform,
              ip: event.device.ip,
              mac: event.device.mac,
              tags: event.device.tags,
            }
          : undefined,

        // Session — named fields only
        session: event.session
          ? {
              sessionId: event.session.sessionId,
              startedAt: event.session.startedAt,
              endedAt: event.session.endedAt,
              duration: event.session.duration,
            }
          : undefined,

        // Location — named fields only
        location: event.location
          ? {
              zone: event.location.zone,
              building: event.location.building,
              floor: event.location.floor,
              coordinates: event.location.coordinates
                ? { lat: event.location.coordinates.lat, lng: event.location.coordinates.lng }
                : undefined,
            }
          : undefined,

        // Evidence — closed element shape around one DECLARED OPEN SLOT (`data`,
        // which is Record<string, unknown> on the request type).
        evidence: event.evidence?.map((e) => ({
          type: e.type,
          timestamp: e.timestamp,
          data: e.data,
        })),

        // DECLARED OPEN SLOT — the caller's own Record<string, unknown>, carried
        // under its own key rather than merged into the event.
        customFields: event.customFields,
      },
    };

    // Add host if available
    if (event.device?.ip) {
      payload.host = event.device.ip;
    }

    return { ok: true, payload };
  }
}

/** The three config fields the HEC event shape needs. */
export type SplunkHecEventConfig = Pick<Required<SplunkConfig>, 'index' | 'source' | 'sourcetype'>;

/** A refusal is typed and carries no payload: the caller sends nothing. */
export type HecEventResult = { ok: true; payload: Record<string, unknown> } | { ok: false; reason: string };

/** The adapter's own builder, exported: pure and deterministic, a typed refusal instead of a wall-clock time. */
export const splunkHecEvent = SplunkAdapter.buildEventPayload;
