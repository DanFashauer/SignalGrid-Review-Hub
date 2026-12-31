import Foundation

// MARK: - Shared JSON

public enum JSONValue: Codable, Hashable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }

    public var displayText: String {
        switch self {
        case .string(let value): return value
        case .number(let value):
            return value.rounded() == value ? String(Int(value)) : String(value)
        case .bool(let value): return value ? "true" : "false"
        case .object(let value):
            return value.keys.sorted().map { "\($0): \(value[$0]?.displayText ?? "")" }.joined(separator: ", ")
        case .array(let value): return value.map(\.displayText).joined(separator: ", ")
        case .null: return "—"
        }
    }
}

public enum TriStateBool: Hashable, Sendable {
    case value(Bool)
    case unknown

    public var displayText: String {
        switch self {
        case .value(true): return "Yes"
        case .value(false): return "No"
        case .unknown: return "Unknown"
        }
    }
}

extension TriStateBool: Codable {
    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let value = try? container.decode(Bool.self) {
            self = .value(value)
        } else if let value = try? container.decode(String.self), value == "unknown" {
            self = .unknown
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Expected a Boolean or the string 'unknown'"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .value(let value): try container.encode(value)
        case .unknown: try container.encode("unknown")
        }
    }
}

// MARK: - Auth and tenancy

public enum Role: String, Codable, CaseIterable, Hashable, Sendable {
    case owner
    case admin
    case `operator`
    case auditor
    case connector
}

public struct DemoKey: Codable, Hashable, Identifiable, Sendable {
    public var id: String { token }
    public let tenant: String
    public let role: Role
    public let token: String
    public let keyReference: String

    public init(tenant: String, role: Role, token: String, keyReference: String) {
        self.tenant = tenant
        self.role = role
        self.token = token
        self.keyReference = keyReference
    }
}

public struct Principal: Codable, Hashable, Sendable {
    public let tenantId: String
    public let principalType: String
    public let subjectId: String
    public let role: Role
    public let keyReference: String
}

public struct Tenant: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let slug: String
    public let name: String
    public let createdAt: String
}

public struct TenantContext: Codable, Hashable, Sendable {
    public let principal: Principal
    public let tenant: Tenant
}

// MARK: - Decision core

public enum DecisionOutcome: String, Codable, CaseIterable, Hashable, Sendable {
    case allow
    case stepUp = "step_up"
    case restrict
    case deny

    public var title: String {
        switch self {
        case .allow: return "Allow"
        case .stepUp: return "Step-up"
        case .restrict: return "Restrict"
        case .deny: return "Deny"
        }
    }
}

public enum Severity: String, Codable, CaseIterable, Hashable, Sendable {
    case low
    case medium
    case high
    case critical
}

public enum ReviewStatus: String, Codable, Hashable, Sendable {
    case notRequired = "not_required"
    case pendingReview = "pending_review"
    case reviewed
}

public struct MatchedRule: Codable, Hashable, Identifiable, Sendable {
    public var id: String { ruleId }
    public let ruleId: String
    public let reasonCode: String
    public let outcome: DecisionOutcome
    public let severity: Severity

    public init(ruleId: String, reasonCode: String, outcome: DecisionOutcome, severity: Severity) {
        self.ruleId = ruleId
        self.reasonCode = reasonCode
        self.outcome = outcome
        self.severity = severity
    }
}

public struct Decision: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let identityId: String
    public let deviceId: String
    public let workflowId: String
    public let outcome: DecisionOutcome
    public let policyId: String
    public let policyVersionId: String
    public let policyVersion: Int
    public let matchedRules: [MatchedRule]
    public let reasonCodes: [String]
    public let signalIds: [String]
    public let evidenceSnapshotId: String
    public let requestContext: [String: String]
    public let latencyMs: Int
    public let createdAt: String
    public let reviewStatus: ReviewStatus
    public let reviewable: Bool
    public let explanation: String
    /// Which build of the core decision path derived these facts.
    ///
    /// OPTIONAL on every carrier, mirroring `lib/signalgrid-core/src/types.ts`: absence
    /// means "minted before the provenance stamp existed" and renders as `unstamped`,
    /// never as version zero.
    public let coreNormalizationVersion: Int?

    public init(
        id: String,
        tenantId: String,
        identityId: String,
        deviceId: String,
        workflowId: String,
        outcome: DecisionOutcome,
        policyId: String,
        policyVersionId: String,
        policyVersion: Int,
        matchedRules: [MatchedRule],
        reasonCodes: [String],
        signalIds: [String],
        evidenceSnapshotId: String,
        requestContext: [String: String],
        latencyMs: Int,
        createdAt: String,
        reviewStatus: ReviewStatus,
        reviewable: Bool,
        explanation: String,
        coreNormalizationVersion: Int? = nil
    ) {
        self.id = id
        self.tenantId = tenantId
        self.identityId = identityId
        self.deviceId = deviceId
        self.workflowId = workflowId
        self.outcome = outcome
        self.policyId = policyId
        self.policyVersionId = policyVersionId
        self.policyVersion = policyVersion
        self.matchedRules = matchedRules
        self.reasonCodes = reasonCodes
        self.signalIds = signalIds
        self.evidenceSnapshotId = evidenceSnapshotId
        self.requestContext = requestContext
        self.latencyMs = latencyMs
        self.createdAt = createdAt
        self.reviewStatus = reviewStatus
        self.reviewable = reviewable
        self.explanation = explanation
        self.coreNormalizationVersion = coreNormalizationVersion
    }
}

public struct EvaluateRequest: Codable, Hashable, Sendable {
    public let identityRef: String
    public let deviceRef: String
    public let workflowKey: String
    public let requestContext: [String: String]?

    public init(
        identityRef: String,
        deviceRef: String,
        workflowKey: String,
        requestContext: [String: String]? = nil
    ) {
        self.identityRef = identityRef
        self.deviceRef = deviceRef
        self.workflowKey = workflowKey
        self.requestContext = requestContext
    }
}

public struct EvaluateResult: Codable, Hashable, Sendable {
    public let decisionId: String
    public let outcome: DecisionOutcome
    public let reasonCodes: [String]
    public let policyId: String
    public let policyVersion: Int
    public let policyVersionId: String
    public let evidenceSnapshotId: String
    public let matchedRules: [MatchedRule]
    public let reviewable: Bool
    public let latencyMs: Int
    public let explanation: String
    /// Which build of the core decision path derived these facts.
    ///
    /// OPTIONAL on every carrier, mirroring `lib/signalgrid-core/src/types.ts`: absence
    /// means "minted before the provenance stamp existed" and renders as `unstamped`,
    /// never as version zero.
    public let coreNormalizationVersion: Int?

    public init(
        decisionId: String,
        outcome: DecisionOutcome,
        reasonCodes: [String],
        policyId: String,
        policyVersion: Int,
        policyVersionId: String,
        evidenceSnapshotId: String,
        matchedRules: [MatchedRule],
        reviewable: Bool,
        latencyMs: Int,
        explanation: String,
        coreNormalizationVersion: Int? = nil
    ) {
        self.decisionId = decisionId
        self.outcome = outcome
        self.reasonCodes = reasonCodes
        self.policyId = policyId
        self.policyVersion = policyVersion
        self.policyVersionId = policyVersionId
        self.evidenceSnapshotId = evidenceSnapshotId
        self.matchedRules = matchedRules
        self.reviewable = reviewable
        self.latencyMs = latencyMs
        self.explanation = explanation
        self.coreNormalizationVersion = coreNormalizationVersion
    }
}

// MARK: - Evidence

public enum ComplianceState: String, Codable, Hashable, Sendable {
    case compliant
    case nonCompliant = "non_compliant"
    case unknown
}

public enum Freshness: String, Codable, Hashable, Sendable {
    case fresh
    case stale
    case expired
    case missing
    case unknown
}

public struct DecisionEvidence: Codable, Hashable, Sendable {
    public let identityEnabled: TriStateBool
    public let deviceManaged: TriStateBool
    public let deviceCompliance: ComplianceState
    public let deviceEncrypted: TriStateBool
    public let osSupported: TriStateBool
    public let ownerType: String
    public let postureFreshness: Freshness
    public let workflowRiskTier: String
    public let custodyState: String
    public let dockChargeState: String
    public let tamperState: String
    public let dockState: String
    public let baselineCompliance: String
    public let badgeBinding: String
    public let criticalSignalsPresent: Bool
    public let badgeEscalation: BadgeEscalationEvidence?
}

public struct NormalizedSignal: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let connectorId: String
    public let subjectType: String
    public let subjectId: String
    public let category: String
    public let value: JSONValue
    public let observedAt: String
    public let freshness: Freshness
    public let sourceReference: String
}

public struct EvidenceSnapshot: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let decisionId: String
    public let capturedAt: String
    public let evidence: DecisionEvidence
    public let signalsUsed: [NormalizedSignal]
    public let policyVersionId: String
    public let policyVersion: Int
    public let sourceReferences: [String]
    public let digest: String
    /// Which build of the core decision path derived these facts.
    ///
    /// OPTIONAL on every carrier, mirroring `lib/signalgrid-core/src/types.ts`: absence
    /// means "minted before the provenance stamp existed" and renders as `unstamped`,
    /// never as version zero.
    public let coreNormalizationVersion: Int?

    public init(
        id: String,
        tenantId: String,
        decisionId: String,
        capturedAt: String,
        evidence: DecisionEvidence,
        signalsUsed: [NormalizedSignal],
        policyVersionId: String,
        policyVersion: Int,
        sourceReferences: [String],
        digest: String,
        coreNormalizationVersion: Int? = nil
    ) {
        self.id = id
        self.tenantId = tenantId
        self.decisionId = decisionId
        self.capturedAt = capturedAt
        self.evidence = evidence
        self.signalsUsed = signalsUsed
        self.policyVersionId = policyVersionId
        self.policyVersion = policyVersion
        self.sourceReferences = sourceReferences
        self.digest = digest
        self.coreNormalizationVersion = coreNormalizationVersion
    }
}

/// A snapshot together with the SERVER's verdict on its digest. `GET
/// /v1/decisions/:id/evidence` recomputes the content digest and answers
/// `verified: false` on tamper; the client used to decode that flag and drop it,
/// rendering a green "Verified" seal over a failed check (2026-09-05). The flag
/// travels with the snapshot so no view can show one without the other.
public struct EvidenceFetch: Hashable, Sendable {
    public let snapshot: EvidenceSnapshot
    /// True only when the server said the digest recomputed. False is a tamper
    /// signal and must render as one.
    public let verified: Bool

    public init(snapshot: EvidenceSnapshot, verified: Bool) {
        self.snapshot = snapshot
        self.verified = verified
    }
}

// MARK: - Sessions

public enum SessionStatus: String, Codable, Hashable, Sendable {
    case active
    case ended
    case expired
}

public struct Session: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let identityRef: String
    public let deviceRef: String
    public let workflowKey: String
    public let status: SessionStatus
    public let outcome: DecisionOutcome
    public let decisionId: String
    public let createdAt: String
    public let lastSeenAt: String
    public let expiresAt: String
}

public struct SessionStartResult: Codable, Hashable, Sendable {
    public let session: Session
    public let decision: EvaluateResult
}

// MARK: - Metrics, connectors, policies, audit

public struct MetricsSummary: Codable, Hashable, Sendable {
    public let totalDecisions: Int
    public let byOutcome: [String: Int]
    public let allowRate: Double
    public let restrictDenyRate: Double
    public let avgLatencyMs: Double
    public let p95LatencyMs: Double
    public let decisionsWithPolicyVersion: Int
    public let decisionsWithEvidence: Int
    public let pendingReview: Int

    public init(
        totalDecisions: Int,
        byOutcome: [String: Int],
        allowRate: Double,
        restrictDenyRate: Double,
        avgLatencyMs: Double,
        p95LatencyMs: Double,
        decisionsWithPolicyVersion: Int,
        decisionsWithEvidence: Int,
        pendingReview: Int
    ) {
        self.totalDecisions = totalDecisions
        self.byOutcome = byOutcome
        self.allowRate = allowRate
        self.restrictDenyRate = restrictDenyRate
        self.avgLatencyMs = avgLatencyMs
        self.p95LatencyMs = p95LatencyMs
        self.decisionsWithPolicyVersion = decisionsWithPolicyVersion
        self.decisionsWithEvidence = decisionsWithEvidence
        self.pendingReview = pendingReview
    }

    public func count(for outcome: DecisionOutcome) -> Int {
        byOutcome[outcome.rawValue] ?? 0
    }
}

public enum ConnectorStatus: String, Codable, Hashable, Sendable {
    case healthy
    case degraded
    case neverSynced = "never_synced"
}

public struct Connector: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let kind: String
    public let mode: String
    public let ingestionMode: String?
    public let permissionScope: String
    public let credentialRef: String
    public let status: ConnectorStatus
    public let lastSyncAt: String?
}

public struct ConnectorSyncRun: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let connectorId: String
    public let startedAt: String
    public let completedAt: String
    public let status: String
    public let recordsProcessed: Int
    public let signalsNormalized: Int
    public let note: String
}

public struct Policy: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let key: String
    public let name: String
    public let description: String
    public let workflowPattern: String
    public let activeVersionId: String
}

public struct PolicyRule: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let description: String
    public let match: [JSONValue]
    public let outcome: DecisionOutcome
    public let reasonCode: String
    public let severity: Severity
}

public enum PolicyVersionStatus: String, Codable, Hashable, Sendable {
    case active
    case superseded
    case draft
}

public struct PolicyVersion: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    public let policyId: String
    public let version: Int
    public let status: PolicyVersionStatus
    public let rules: [PolicyRule]
    public let createdAt: String
    public let digest: String
}

public struct AuditEvent: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let tenantId: String
    /// A durable global-ledger record has no tenant-local sequence.
    public let sequence: Int?
    public let type: String
    public let actor: String
    public let subject: String
    public let summary: String
    public let references: [String]
    public let recordedAt: String
    public let previousDigest: String
    public let digest: String
    public var digestScope: String? = nil
    public var ledgerRecord: JSONValue? = nil

    // The /v1/audit API sends `seq` and `prevDigest`; map them to the model names.
    enum CodingKeys: String, CodingKey {
        case id, tenantId
        case sequence = "seq"
        case type, actor, subject, summary, references, recordedAt
        case previousDigest = "prevDigest"
        case digest, digestScope, ledgerRecord
    }
}

public struct AuditChain: Codable, Hashable, Sendable {
    public let valid: Bool
    public let eventCount: Int
    public let firstInvalidSequence: Int?
    public let firstInvalidLedgerIndex: Int?
    public let scope: String
    public let truncated: Bool?
    public let evictedCount: Int?

    public var isFullyVerified: Bool { valid && truncated == false }

    public var verificationLabel: String {
        if isFullyVerified { return "Chain verified" }
        if valid { return "Partially verified" }
        return firstInvalidSequence != nil || firstInvalidLedgerIndex != nil ? "Chain invalid" : "Chain unverified"
    }

    public var coverageDescription: String {
        let count = scope == "global-ledger"
            ? "\(eventCount) records in the global ledger (all tenants)"
            : "\(eventCount) events in this tenant's chain"
        if truncated == nil { return count + "; history coverage unreported" }
        if truncated == true {
            return count + (scope == "global-ledger"
                ? "; later records are not verified" : "; earlier events are not verified")
        }
        return count
    }

    // Used by the deterministic mock; its complete in-process fixture is known.
    init(valid: Bool, eventCount: Int, firstInvalidSequence: Int?) {
        self.valid = valid
        self.eventCount = eventCount
        self.firstInvalidSequence = firstInvalidSequence
        self.firstInvalidLedgerIndex = nil
        self.scope = "tenant"
        self.truncated = false
        self.evictedCount = 0
    }

    enum CodingKeys: String, CodingKey {
        case valid, ok, scope, truncated, evictedCount, count, brokenAtIndex
        case eventCount = "length"
        case firstInvalidSequence = "brokenAtSeq"
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        func invalid() -> DecodingError {
            .dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Ambiguous or malformed audit verification"))
        }
        let memory = values.contains(.valid)
        guard memory != values.contains(.ok) else { throw invalid() }
        valid = try values.decode(Bool.self, forKey: memory ? .valid : .ok)
        eventCount = try values.decode(Int.self, forKey: memory ? .eventCount : .count)
        guard eventCount >= 0 && eventCount <= 9_007_199_254_740_991 else { throw invalid() }
        truncated = try values.decodeIfPresent(Bool.self, forKey: .truncated)
        evictedCount = try values.decodeIfPresent(Int.self, forKey: .evictedCount)
        let statedScope = try values.decodeIfPresent(String.self, forKey: .scope)
        scope = memory ? "tenant" : "global-ledger"
        guard statedScope == nil || statedScope == scope else { throw invalid() }
        firstInvalidSequence = try values.decodeIfPresent(Int.self, forKey: .firstInvalidSequence)
        firstInvalidLedgerIndex = try values.decodeIfPresent(Int.self, forKey: .brokenAtIndex)
        if let evictedCount {
            guard evictedCount >= 0 && evictedCount <= 9_007_199_254_740_991,
                  evictedCount == 0 || truncated == true else { throw invalid() }
        }
        guard memory ? firstInvalidLedgerIndex == nil : firstInvalidSequence == nil else { throw invalid() }
        if valid && (firstInvalidSequence != nil || firstInvalidLedgerIndex != nil) { throw invalid() }
        if let sequence = firstInvalidSequence {
            let evicted = evictedCount ?? 0
            guard sequence > evicted && sequence - evicted <= eventCount else { throw invalid() }
        }
        if let index = firstInvalidLedgerIndex {
            guard index >= 0 && index < eventCount else { throw invalid() }
        }
    }

    public func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        if scope == "global-ledger" {
            try values.encode(valid, forKey: .ok)
            try values.encode(eventCount, forKey: .count)
            try values.encodeIfPresent(firstInvalidLedgerIndex, forKey: .brokenAtIndex)
        } else {
            try values.encode(valid, forKey: .valid)
            try values.encode(eventCount, forKey: .eventCount)
            try values.encodeIfPresent(firstInvalidSequence, forKey: .firstInvalidSequence)
            try values.encodeIfPresent(evictedCount, forKey: .evictedCount)
        }
        try values.encode(scope, forKey: .scope)
        try values.encodeIfPresent(truncated, forKey: .truncated)
    }
}

public struct AuditResponse: Codable, Hashable, Sendable {
    public let events: [AuditEvent]
    public let chain: AuditChain
}

// MARK: - Embedded app workflow

public enum AppVertical: String, Codable, CaseIterable, Hashable, Sendable {
    case healthcare
    case warehouse
    case industrial
    case globalFleet = "global_fleet"
    case retail
    case dataCenter = "data_center"
    case government

    public var title: String {
        switch self {
        case .healthcare: return "Healthcare"
        case .warehouse: return "Warehouse"
        case .industrial: return "Industrial"
        case .globalFleet: return "Global fleet"
        case .retail: return "Retail"
        case .dataCenter: return "Data center"
        case .government: return "Government"
        }
    }
}

public enum AppRiskTier: String, Codable, Hashable, Sendable {
    case standard
    case elevated
    case critical
}

public struct AppAction: Codable, Hashable, Identifiable, Sendable {
    public var id: String { key }
    public let key: String
    public let label: String
    public let riskTier: AppRiskTier
    public let sensitive: Bool
    public let gatedByStepUp: Bool
}

public struct AppIntegration: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let category: String
    public let vertical: AppVertical
    public let workflowKey: String
    public let actions: [AppAction]
}

public enum AppActionDisposition: String, Codable, Hashable, Sendable {
    case auto
    case assist
    case stepUp = "step_up"
    case blocked
    case applied
}

public struct AppActionPlan: Codable, Hashable, Identifiable, Sendable {
    public var id: String { key }
    public let key: String
    public let label: String
    public let riskTier: AppRiskTier
    public let sensitive: Bool
    public let disposition: AppActionDisposition
    public let requiresConfirmation: Bool
    public let reason: String

    // A public memberwise init is required so host-app consumers (e.g. WardlinkDemo)
    // can construct/override a plan across the module boundary; the default
    // memberwise init of a public struct is only `internal`.
    public init(
        key: String,
        label: String,
        riskTier: AppRiskTier,
        sensitive: Bool,
        disposition: AppActionDisposition,
        requiresConfirmation: Bool,
        reason: String
    ) {
        self.key = key
        self.label = label
        self.riskTier = riskTier
        self.sensitive = sensitive
        self.disposition = disposition
        self.requiresConfirmation = requiresConfirmation
        self.reason = reason
    }
}

public enum AppSessionMode: String, Codable, Hashable, Sendable {
    case proceed
    case assist
    case stepUp = "step_up"
    case hold
    case deny
}

public struct AppSessionPlan: Codable, Hashable, Sendable {
    public let integrationId: String
    public let integrationName: String
    public let outcome: DecisionOutcome
    public let mode: AppSessionMode
    public let summary: String
    public let actions: [AppActionPlan]
}

public struct AppWorkflowRequest: Codable, Hashable, Sendable {
    public let integrationId: String
    public let identityRef: String
    public let deviceRef: String
    public let requestContext: [String: String]?

    public init(
        integrationId: String,
        identityRef: String,
        deviceRef: String,
        requestContext: [String: String]? = nil
    ) {
        self.integrationId = integrationId
        self.identityRef = identityRef
        self.deviceRef = deviceRef
        self.requestContext = requestContext
    }
}

public struct AppWorkflowEvaluation: Codable, Hashable, Sendable {
    public let decision: EvaluateResult
    public let plan: AppSessionPlan
}

// MARK: - Fixture selections

public struct TrustScenario: Identifiable, Hashable, Sendable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let identityRef: String
    public let deviceRef: String
    public let workflowKey: String
    public let expectedOutcome: DecisionOutcome

    public init(
        id: String,
        title: String,
        subtitle: String,
        identityRef: String,
        deviceRef: String,
        workflowKey: String,
        expectedOutcome: DecisionOutcome
    ) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.identityRef = identityRef
        self.deviceRef = deviceRef
        self.workflowKey = workflowKey
        self.expectedOutcome = expectedOutcome
    }
}

// MARK: - Fleet (open-source MDM) posture — GET /cp/v1/fleet-mdm

public struct FleetPostureHost: Codable, Hashable, Identifiable, Sendable {
    public var id: String { hostRef }
    public let hostRef: String
    public let deviceManaged: Bool
    public let deviceCompliance: String
    public let baselineCompliance: String
    public let postureFreshness: String
    public let enforceable: Bool
    public let assurance: String
    public let rationale: String
    public init(hostRef: String, deviceManaged: Bool, deviceCompliance: String, baselineCompliance: String, postureFreshness: String, enforceable: Bool, assurance: String, rationale: String) {
        self.hostRef = hostRef; self.deviceManaged = deviceManaged; self.deviceCompliance = deviceCompliance
        self.baselineCompliance = baselineCompliance; self.postureFreshness = postureFreshness
        self.enforceable = enforceable; self.assurance = assurance; self.rationale = rationale
    }
}

public struct FleetPostureSummary: Codable, Hashable, Sendable {
    public let hosts: Int
    public let managed: Int
    public let enforceable: Int
    public let diskEncrypted: Int
    public let nonCompliant: Int
    public let raiseStepUp: Int
    public init(hosts: Int, managed: Int, enforceable: Int, diskEncrypted: Int, nonCompliant: Int, raiseStepUp: Int) {
        self.hosts = hosts; self.managed = managed; self.enforceable = enforceable
        self.diskEncrypted = diskEncrypted; self.nonCompliant = nonCompliant; self.raiseStepUp = raiseStepUp
    }
}

public struct FleetPosture: Codable, Hashable, Sendable {
    /// The route's provenance statement (review finding): /cp/v1/fleet-mdm serves
    /// FIXTURE host posture, and in Live API mode an operator must not mistake the
    /// canned demo hosts for the connected tenant's device estate. Kept and shown,
    /// never discarded.
    public let note: String?
    public let observedAt: String
    public let summary: FleetPostureSummary
    public let signals: [FleetPostureHost]
    public init(note: String? = nil, observedAt: String, summary: FleetPostureSummary, signals: [FleetPostureHost]) {
        self.note = note; self.observedAt = observedAt; self.summary = summary; self.signals = signals
    }
}
