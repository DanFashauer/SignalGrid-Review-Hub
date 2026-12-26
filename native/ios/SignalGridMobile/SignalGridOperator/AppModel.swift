import Foundation
import Observation
import SignalGridMobileCore

@MainActor
@Observable
final class AppModel {
    enum ConnectionMode: String, CaseIterable, Identifiable {
        case demo
        case live

        var id: String { rawValue }
        var title: String { self == .demo ? "Offline demo" : "Live API" }
    }

    var mode: ConnectionMode = .demo
    var context: TenantContext?
    var metrics: MetricsSummary?
    var decisions: [Decision] = []
    var connectors: [Connector] = []
    var policies: [Policy] = []
    var fleetPosture: FleetPosture?
    var audit: AuditResponse?
    var appIntegrations: [AppIntegration] = []
    var activeSession: Session?
    var lastEvaluation: EvaluateResult?
    var lastAppEvaluation: AppWorkflowEvaluation?
    var isLoading = false
    var isEvaluating = false
    var errorMessage: String?
    var lastRefresh: Date?
    var baseURLText: String
    var tokenPresent = false

    @ObservationIgnored private var api: any SignalGridAPI
    @ObservationIgnored private let keychain: any LiveCredentialStoring
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let liveAPI: (APIConfiguration) -> any SignalGridAPI
    @ObservationIgnored private var evidenceCache: [String: EvidenceFetch] = [:]
    @ObservationIgnored private var connectionID = UUID()

    init(api: any SignalGridAPI = MockSignalGridAPI(),
         keychain: any LiveCredentialStoring = KeychainStore(),
         defaults: UserDefaults = .standard,
         liveAPI: @escaping (APIConfiguration) -> any SignalGridAPI = { LiveSignalGridAPI(configuration: $0) }) {
        self.api = api
        self.keychain = keychain
        self.defaults = defaults
        self.liveAPI = liveAPI
        self.baseURLText = defaults.string(forKey: "signalgrid.baseURL")
            // Loopback default for the local dev/demo control plane only — the same
            // exemption the insecure_url rule already grants the "localhost" spelling.
            // Any non-loopback base URL must be HTTPS; the rule still enforces that.
            // swiftlint:disable:next insecure_url
            ?? "http://127.0.0.1:5174/api"
        self.tokenPresent = keychain.load() != nil
    }

    var isLive: Bool { mode == .live }

    private func selectConnection(api: any SignalGridAPI, mode: ConnectionMode) {
        connectionID = UUID()
        self.api = api
        self.mode = mode
        context = nil
        metrics = nil
        decisions = []
        connectors = []
        policies = []
        fleetPosture = nil
        audit = nil
        appIntegrations = []
        activeSession = nil
        lastEvaluation = nil
        lastAppEvaluation = nil
        lastRefresh = nil
        errorMessage = nil
        evidenceCache.removeAll()
        isLoading = false
        isEvaluating = false
    }

    func bootstrap() async {
        guard !isLoading else { return }
        let currentID = connectionID
        let selectedAPI = api
        isLoading = true
        errorMessage = nil
        defer { if currentID == connectionID { isLoading = false } }

        do {
            async let contextValue = selectedAPI.fetchContext()
            async let metricsValue = selectedAPI.fetchMetrics()
            async let decisionsValue = selectedAPI.fetchDecisions()
            async let connectorsValue = selectedAPI.fetchConnectors()
            async let policiesValue = selectedAPI.fetchPolicies()
            async let auditValue = selectedAPI.fetchAudit()
            async let integrationsValue = selectedAPI.fetchAppIntegrations(vertical: nil)

            let values = try await (contextValue, metricsValue, decisionsValue, connectorsValue,
                                    policiesValue, auditValue, integrationsValue)
            guard currentID == connectionID else { return }
            (context, metrics, decisions, connectors, policies, audit, appIntegrations) = values
            // Fleet (open-source MDM) posture via the control plane — non-fatal.
            let fleet = try? await selectedAPI.fetchFleetPosture()
            guard currentID == connectionID else { return }
            fleetPosture = fleet
            lastRefresh = Date()
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func refresh() async {
        await bootstrap()
    }

    /// Startup entry point. The `-LiveBaseURL <url> -LiveToken <token>` launch-arg
    /// live connect is a SIMULATOR-ONLY convenience (Settings can't be typed into
    /// via simctl) and is compiled out of device builds entirely: this public
    /// Review-Hub app must never be launch-arg-pointed at a live endpoint on a real
    /// device. The Settings-driven `connectLive()` path (Keychain-backed, signed
    /// builds) remains the only live route off-simulator.
    func startup() async {
        #if targetEnvironment(simulator)
        let d = UserDefaults.standard
        // LOOPBACK-ONLY (review finding): a simulator can reach live/production APIs,
        // so compiling this path out of device builds is not enough to keep the public
        // Review Hub fixture-backed. The launch-arg convenience exists to point demos
        // at a LOCALLY running api-server; that is loopback, and that is all this
        // accepts — any other host is ignored and the app stays on fixtures.
        if let base = d.string(forKey: "LiveBaseURL"), !base.isEmpty,
           let token = d.string(forKey: "LiveToken"), !token.isEmpty,
           let url = URL(string: base), Self.isLoopbackHost(url) {
            // Launch-arg live connect for demos. Use the token IN-MEMORY only — an
            // unsigned simulator build has no Keychain entitlement (errSecMissingEntitlement
            // -34018), so connectLive()'s keychain.save() would fail. The Settings-driven
            // path still persists to Keychain on a signed build.
            defaults.set(base, forKey: "signalgrid.baseURL")
            baseURLText = base
            tokenPresent = true
            selectConnection(api: liveAPI(APIConfiguration(baseURL: url, bearerToken: token)), mode: .live)
            await bootstrap()
            return
        }
        #endif
        await bootstrap()
    }

    func useDemoMode() async {
        selectConnection(api: MockSignalGridAPI(), mode: .demo)
        await bootstrap()
    }

    static func isLoopbackHost(_ u: URL) -> Bool {
        let host = (u.host ?? "").lowercased()
        return host == "localhost" || host == "127.0.0.1" || host == "::1"
    }

    /// The bearer token typed into Settings is persisted to the Keychain and sent on
    /// every request. ATS permits cleartext to local-network and `.local` names, so
    /// a plain-http URL to a local-network name would carry it in the clear. Only https, or http to a
    /// loopback host, is an acceptable transport (2026-09-05 — the launch-arg path
    /// had this guard; the Settings path, the one the comment above calls the only
    /// live route off-simulator, did not).
    static func isTransportAcceptable(_ u: URL) -> Bool {
        let scheme = (u.scheme ?? "").lowercased()
        return scheme == "https" || (scheme == "http" && isLoopbackHost(u))
    }

    func connectLive(baseURL: String, token: String) async -> Bool {
        guard let url = URL(string: baseURL), !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            errorMessage = "Enter a valid API base URL and bearer token."
            return false
        }
        guard Self.isTransportAcceptable(url) else {
            errorMessage = "The live API base URL must use https (http is accepted only for localhost / 127.0.0.1) — the bearer token would otherwise travel in the clear."
            return false
        }

        do {
            try keychain.save(token: token)
        } catch {
            errorMessage = error.localizedDescription
            return false
        }

        defaults.set(baseURL, forKey: "signalgrid.baseURL")
        baseURLText = baseURL
        tokenPresent = true
        selectConnection(api: liveAPI(APIConfiguration(baseURL: url, bearerToken: token)), mode: .live)
        let selectedID = connectionID
        await bootstrap()
        return selectedID == connectionID && errorMessage == nil
    }

    func reconnectSavedLiveMode() async -> Bool {
        guard let token = keychain.load(), let url = URL(string: baseURLText) else {
            errorMessage = "No saved live API token is available."
            return false
        }
        guard Self.isTransportAcceptable(url) else {
            errorMessage = "The saved live API base URL is not https (or http to localhost); refusing to send the saved token over it."
            return false
        }
        selectConnection(api: liveAPI(APIConfiguration(baseURL: url, bearerToken: token)), mode: .live)
        let selectedID = connectionID
        await bootstrap()
        return selectedID == connectionID && errorMessage == nil
    }

    func forgetLiveCredentials() async {
        keychain.delete()
        tokenPresent = false
        await useDemoMode()
    }

    func evaluate(scenario: TrustScenario) async {
        guard !isEvaluating else { return }
        let currentID = connectionID
        let selectedAPI = api
        isEvaluating = true
        errorMessage = nil
        defer { if currentID == connectionID { isEvaluating = false } }

        do {
            let result = try await selectedAPI.evaluate(
                EvaluateRequest(
                    identityRef: scenario.identityRef,
                    deviceRef: scenario.deviceRef,
                    workflowKey: scenario.workflowKey,
                    requestContext: [
                        "surface": "signalgrid-ios-operator",
                        "scenario": scenario.id
                    ]
                )
            )
            guard currentID == connectionID else { return }
            lastEvaluation = result
            let currentDecisions = try await selectedAPI.fetchDecisions()
            guard currentID == connectionID else { return }
            decisions = currentDecisions
            let currentMetrics = try await selectedAPI.fetchMetrics()
            guard currentID == connectionID else { return }
            metrics = currentMetrics
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func evaluateApp(integration: AppIntegration, scenario: TrustScenario) async {
        guard !isEvaluating else { return }
        let currentID = connectionID
        let selectedAPI = api
        isEvaluating = true
        errorMessage = nil
        defer { if currentID == connectionID { isEvaluating = false } }

        do {
            let result = try await selectedAPI.evaluateAppWorkflow(
                AppWorkflowRequest(
                    integrationId: integration.id,
                    identityRef: scenario.identityRef,
                    deviceRef: scenario.deviceRef,
                    requestContext: [
                        "surface": "signalgrid-ios-operator",
                        "vertical": integration.vertical.rawValue
                    ]
                )
            )
            guard currentID == connectionID else { return }
            lastAppEvaluation = result
            lastEvaluation = result.decision
            let currentDecisions = try await selectedAPI.fetchDecisions()
            guard currentID == connectionID else { return }
            decisions = currentDecisions
            let currentMetrics = try await selectedAPI.fetchMetrics()
            guard currentID == connectionID else { return }
            metrics = currentMetrics
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func startSession(scenario: TrustScenario) async {
        guard !isEvaluating else { return }
        let currentID = connectionID
        let selectedAPI = api
        isEvaluating = true
        errorMessage = nil
        defer { if currentID == connectionID { isEvaluating = false } }

        do {
            let started = try await selectedAPI.startSession(
                EvaluateRequest(
                    identityRef: scenario.identityRef,
                    deviceRef: scenario.deviceRef,
                    workflowKey: scenario.workflowKey,
                    requestContext: ["surface": "signalgrid-ios-operator"]
                ),
                ttlSeconds: 900
            )
            guard currentID == connectionID else { return }
            activeSession = started.session
            lastEvaluation = started.decision
            let currentDecisions = try await selectedAPI.fetchDecisions()
            guard currentID == connectionID else { return }
            decisions = currentDecisions
            let currentMetrics = try await selectedAPI.fetchMetrics()
            guard currentID == connectionID else { return }
            metrics = currentMetrics
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func refreshSession() async {
        guard let activeSession else { return }
        let currentID = connectionID
        let selectedAPI = api
        errorMessage = nil
        do {
            let session = try await selectedAPI.refreshSession(id: activeSession.id, ttlSeconds: 900)
            guard currentID == connectionID else { return }
            self.activeSession = session
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func endSession() async {
        guard let activeSession else { return }
        let currentID = connectionID
        let selectedAPI = api
        errorMessage = nil
        do {
            let session = try await selectedAPI.endSession(id: activeSession.id)
            guard currentID == connectionID else { return }
            self.activeSession = session.status == .active ? session : nil
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func evidence(for decision: Decision) async -> EvidenceFetch? {
        if let cached = evidenceCache[decision.id] {
            return cached
        }
        let currentID = connectionID
        let selectedAPI = api
        do {
            let value = try await selectedAPI.fetchEvidence(decisionId: decision.id)
            guard currentID == connectionID else { return nil }
            evidenceCache[decision.id] = value
            return value
        } catch {
            guard currentID == connectionID else { return nil }
            errorMessage = error.localizedDescription
            return nil
        }
    }

    func sync(connector: Connector) async {
        let currentID = connectionID
        let selectedAPI = api
        errorMessage = nil
        do {
            _ = try await selectedAPI.syncConnector(id: connector.id)
            guard currentID == connectionID else { return }
            let currentConnectors = try await selectedAPI.fetchConnectors()
            guard currentID == connectionID else { return }
            connectors = currentConnectors
        } catch {
            guard currentID == connectionID else { return }
            errorMessage = error.localizedDescription
        }
    }

    func versions(for policy: Policy) async -> [PolicyVersion] {
        let currentID = connectionID
        let selectedAPI = api
        do {
            let versions = try await selectedAPI.fetchPolicyVersions(policyId: policy.id)
            return currentID == connectionID ? versions : []
        } catch {
            guard currentID == connectionID else { return [] }
            errorMessage = error.localizedDescription
            return []
        }
    }
}
