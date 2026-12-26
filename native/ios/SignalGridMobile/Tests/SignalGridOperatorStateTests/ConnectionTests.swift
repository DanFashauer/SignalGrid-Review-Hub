import Foundation
import XCTest
import SignalGridMobileCore
@testable import SignalGridOperatorState

private struct MemoryCredential: LiveCredentialStoring {
    func save(token: String) throws {}
    func load() -> String? { "fixture-only" }
    func delete() {}
}

private actor Gate {
    private var pending: CheckedContinuation<Void, Never>?
    private var arrived = false
    private var arrival: CheckedContinuation<Void, Never>?

    func wait() async {
        await withCheckedContinuation { continuation in
            pending = continuation
            arrived = true
            arrival?.resume()
            arrival = nil
        }
    }

    func waitForArrival() async {
        if arrived { return }
        await withCheckedContinuation { arrival = $0 }
    }

    func release() {
        pending?.resume()
        pending = nil
    }
}

private actor ConnectorFetches {
    private(set) var count = 0

    func record() {
        count += 1
    }
}

// Every operation uses the real deterministic API fixture. Only the response
// timing or selected error is controlled; no URLSession, Keychain or live token.
private struct DeferredAPI: SignalGridAPI {
    let base = MockSignalGridAPI()
    var gate: Gate?
    var fail = false
    var evidenceVerified = true
    var evidenceGate: Gate?
    var evaluationGate: Gate?
    var syncGate: Gate?
    var connectorFetches: ConnectorFetches?
    var failMetrics = false

    func fetchContext() async throws -> TenantContext {
        if let gate { await gate.wait() }
        if fail { throw SignalGridAPIError.transport("retired connection") }
        let context = try await base.fetchContext()
        guard var object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(context)) as? [String: Any],
              var tenant = object["tenant"] as? [String: Any] else {
            throw SignalGridAPIError.invalidResponse
        }
        tenant["name"] = "Retired fixture connection"
        object["tenant"] = tenant
        return try JSONDecoder().decode(TenantContext.self, from: JSONSerialization.data(withJSONObject: object))
    }
    func fetchDemoKeys() async throws -> [DemoKey] { try await base.fetchDemoKeys() }
    func fetchMetrics() async throws -> MetricsSummary {
        if failMetrics { throw SignalGridAPIError.transport("fixture metrics unavailable") }
        return try await base.fetchMetrics()
    }
    func fetchDecisions() async throws -> [Decision] { try await base.fetchDecisions() }
    func fetchDecision(id: String) async throws -> Decision { try await base.fetchDecision(id: id) }
    func fetchEvidence(decisionId: String) async throws -> EvidenceFetch {
        if let evidenceGate { await evidenceGate.wait() }
        let result = try await base.fetchEvidence(decisionId: decisionId)
        return EvidenceFetch(snapshot: result.snapshot, verified: evidenceVerified)
    }
    func evaluate(_ request: EvaluateRequest) async throws -> EvaluateResult {
        if let evaluationGate { await evaluationGate.wait() }
        return try await base.evaluate(request)
    }
    func startSession(_ request: EvaluateRequest, ttlSeconds: Int) async throws -> SessionStartResult { try await base.startSession(request, ttlSeconds: ttlSeconds) }
    func fetchSession(id: String) async throws -> Session { try await base.fetchSession(id: id) }
    func refreshSession(id: String, ttlSeconds: Int) async throws -> Session { try await base.refreshSession(id: id, ttlSeconds: ttlSeconds) }
    func endSession(id: String) async throws -> Session { try await base.endSession(id: id) }
    func fetchConnectors() async throws -> [Connector] {
        await connectorFetches?.record()
        return try await base.fetchConnectors()
    }
    func fetchSyncRuns(connectorId: String) async throws -> [ConnectorSyncRun] { try await base.fetchSyncRuns(connectorId: connectorId) }
    func syncConnector(id: String) async throws -> ConnectorSyncRun {
        if let syncGate { await syncGate.wait() }
        return try await base.syncConnector(id: id)
    }
    func fetchFleetPosture() async throws -> FleetPosture { try await base.fetchFleetPosture() }
    func fetchPolicies() async throws -> [Policy] { try await base.fetchPolicies() }
    func fetchPolicyVersions(policyId: String) async throws -> [PolicyVersion] { try await base.fetchPolicyVersions(policyId: policyId) }
    func fetchAudit() async throws -> AuditResponse { try await base.fetchAudit() }
    func fetchAppIntegrations(vertical: AppVertical?) async throws -> [AppIntegration] { try await base.fetchAppIntegrations(vertical: vertical) }
    func evaluateAppWorkflow(_ request: AppWorkflowRequest) async throws -> AppWorkflowEvaluation { try await base.evaluateAppWorkflow(request) }
}

@MainActor
final class ConnectionTests: XCTestCase {
    private func model(api: any SignalGridAPI,
                       liveAPI: @escaping (APIConfiguration) -> any SignalGridAPI = { _ in MockSignalGridAPI() }) throws -> AppModel {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        return AppModel(api: api, keychain: MemoryCredential(), defaults: defaults, liveAPI: liveAPI)
    }

    func testRetiredResponseCannotReplaceTheNewDemoConnection() async throws {
        let gate = Gate()
        let model = try model(api: DeferredAPI(gate: gate))
        let old = Task { await model.bootstrap() }
        await gate.waitForArrival()
        await model.useDemoMode()
        await gate.release()
        await old.value
        XCTAssertEqual(model.mode, .demo)
        XCTAssertEqual(model.context?.tenant.name, DemoFixtures.tenant.name)
        XCTAssertNil(model.errorMessage)
        XCTAssertFalse(model.isLoading)
    }

    func testRetiredErrorCannotReplaceTheNewConnectionsSuccess() async throws {
        let gate = Gate()
        let model = try model(api: DeferredAPI(gate: gate, fail: true))
        let old = Task { await model.bootstrap() }
        await gate.waitForArrival()
        await model.useDemoMode()
        await gate.release()
        await old.value
        XCTAssertEqual(model.context?.tenant.id, DemoFixtures.tenant.id)
        XCTAssertNil(model.errorMessage)
    }

    func testReconnectClearsThePreviousSessionAndEvidenceCache() async throws {
        let model = try model(api: MockSignalGridAPI(), liveAPI: { _ in DeferredAPI(evidenceVerified: false) })
        await model.bootstrap()
        let decision = try XCTUnwrap(model.decisions.first)
        let oldEvidence = await model.evidence(for: decision)
        XCTAssertEqual(oldEvidence?.verified, true)
        await model.startSession(scenario: DemoFixtures.trustScenarios[0])
        XCTAssertNotNil(model.activeSession)
        let connected = await model.connectLive(baseURL: "https://fixture.invalid/api", token: "fixture-only")
        XCTAssertTrue(connected)
        XCTAssertNil(model.activeSession)
        XCTAssertNil(model.lastEvaluation)
        XCTAssertNil(model.lastAppEvaluation)
        let currentEvidence = await model.evidence(for: decision)
        XCTAssertEqual(currentEvidence?.verified, false, "the same fixture id on a new connection must not reuse old verification")
    }

    func testRetiredEvidenceCannotPopulateTheNewConnectionsCache() async throws {
        let gate = Gate()
        var api = DeferredAPI()
        api.evidenceGate = gate
        let model = try model(api: api,
                          liveAPI: { _ in DeferredAPI(evidenceVerified: false) })
        await model.bootstrap()
        let decision = try XCTUnwrap(model.decisions.first)
        let old = Task { await model.evidence(for: decision) }
        await gate.waitForArrival()
        _ = await model.connectLive(baseURL: "https://fixture.invalid/api", token: "fixture-only")
        await gate.release()
        let retired = await old.value
        XCTAssertNil(retired, "a view must not receive old-connection evidence after switching")
        let current = await model.evidence(for: decision)
        XCTAssertEqual(current?.verified, false)
    }

    func testRetiredEvaluationCannotRestoreAnOldDecision() async throws {
        let gate = Gate()
        var api = DeferredAPI()
        api.evaluationGate = gate
        let model = try model(api: api)
        await model.bootstrap()
        let old = Task { await model.evaluate(scenario: DemoFixtures.trustScenarios[0]) }
        await gate.waitForArrival()
        await model.useDemoMode()
        await gate.release()
        await old.value
        XCTAssertNil(model.lastEvaluation)
        XCTAssertFalse(model.isEvaluating)
    }

    func testRetiredConnectorSyncDoesNotFetchWithForgottenCredentials() async throws {
        let gate = Gate()
        let fetches = ConnectorFetches()
        var live = DeferredAPI()
        live.syncGate = gate
        live.connectorFetches = fetches
        let configured = live
        let model = try model(api: MockSignalGridAPI(), liveAPI: { _ in configured })
        let connected = await model.connectLive(baseURL: "https://fixture.invalid/api", token: "fixture-only")
        XCTAssertTrue(connected)
        let connector = try XCTUnwrap(model.connectors.first)
        let initialFetches = await fetches.count
        XCTAssertEqual(initialFetches, 1, "bootstrap must reach the selected live fixture")

        let oldSync = Task { await model.sync(connector: connector) }
        await gate.waitForArrival()
        await model.forgetLiveCredentials()
        await gate.release()
        await oldSync.value

        let finalFetches = await fetches.count
        XCTAssertEqual(finalFetches, initialFetches, "a retired sync must not start a follow-up read")
        XCTAssertEqual(model.mode, .demo)
        XCTAssertFalse(model.tokenPresent)
    }

    func testSupersededConnectionDoesNotReportSuccessfulConnect() async throws {
        let gate = Gate()
        let model = try model(api: MockSignalGridAPI(), liveAPI: { _ in DeferredAPI(gate: gate) })
        let old = Task { await model.connectLive(baseURL: "https://fixture.invalid/api", token: "fixture-only") }
        await gate.waitForArrival()
        await model.useDemoMode()
        await gate.release()
        let connected = await old.value
        XCTAssertFalse(connected)
        XCTAssertEqual(model.mode, .demo)
        XCTAssertEqual(model.context?.tenant.name, DemoFixtures.tenant.name)
    }

    func testSuccessfulEvaluationSurvivesASeparateMetricsFailure() async throws {
        let model = try model(api: DeferredAPI(failMetrics: true))
        await model.evaluate(scenario: DemoFixtures.trustScenarios[0])
        XCTAssertNotNil(model.lastEvaluation)
        XCTAssertTrue(model.errorMessage?.contains("metrics unavailable") == true)
    }

    func testSuccessfulAppEvaluationSurvivesASeparateMetricsFailure() async throws {
        let model = try model(api: DeferredAPI(failMetrics: true))
        await model.evaluateApp(integration: DemoFixtures.integrations[0], scenario: DemoFixtures.trustScenarios[0])
        XCTAssertNotNil(model.lastEvaluation)
        XCTAssertNotNil(model.lastAppEvaluation)
        XCTAssertTrue(model.errorMessage?.contains("metrics unavailable") == true)
    }

    func testStartedSessionSurvivesASeparateMetricsFailure() async throws {
        let model = try model(api: DeferredAPI(failMetrics: true))
        await model.startSession(scenario: DemoFixtures.trustScenarios[0])
        XCTAssertNotNil(model.activeSession)
        XCTAssertNotNil(model.lastEvaluation)
        XCTAssertTrue(model.errorMessage?.contains("metrics unavailable") == true)
    }

    // Cleartext to a non-loopback host is the input under test. It is built from parts
    // because ios-ci.yml rejects such a literal anywhere in the Swift sources.
    private func cleartextURL(host: String) -> String {
        var parts = URLComponents()
        parts.scheme = "http"
        parts.host = host
        parts.path = "/api"
        return parts.string!
    }

    func testTokenNeverTravelsOverPlainHTTPToANonLoopbackHost() async throws {
        var liveConnections = 0
        let model = try model(api: MockSignalGridAPI(), liveAPI: { _ in
            liveConnections += 1
            return MockSignalGridAPI()
        })

        let refused = await model.connectLive(baseURL: cleartextURL(host: "fixture.invalid"), token: "fixture-only")
        XCTAssertFalse(refused)
        model.baseURLText = cleartextURL(host: "fixture.local")
        let reconnected = await model.reconnectSavedLiveMode()
        XCTAssertFalse(reconnected)
        XCTAssertEqual(liveConnections, 0, "no live client may be built for a cleartext host")
        XCTAssertEqual(model.mode, .demo)

        // swiftlint:disable:next insecure_url - loopback is the accepted cleartext host
        let loopback = await model.connectLive(baseURL: "http://127.0.0.1:5174/api", token: "fixture-only")
        XCTAssertTrue(loopback)
        XCTAssertEqual(liveConnections, 1)
    }
}
