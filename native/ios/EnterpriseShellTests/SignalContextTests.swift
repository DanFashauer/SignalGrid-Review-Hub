import XCTest

// In Xcode these sources are compiled directly into the test bundle (see
// `EnterpriseShellTests` in ../project.yml), so there is no module to import. Under
// SwiftPM (../Package.swift) the same files are a library, and this brings it in.
// `canImport` keeps one set of tests serving both, with no #if around the tests
// themselves — a divergence there is how two builds start proving different things.
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// Locks the live signal-context layer: how detected posture + demo injection map
/// to engine signals, the zone pre-gate, and `AccessDecision` composition.
final class SignalContextTests: XCTestCase {

    private typealias Env = SignalContext.EnvironmentContext
    private let named = DeviceName(ref: "dev", givenFromOutside: true)

    private func env(expected: String = "clinic",
                     detected: String? = "clinic",
                     screenCaptured: Bool = false,
                     sessionStale: Bool = false,
                     lockedOut: Bool = false,
                     injected: Set<String> = [],
                     postureObserved: Bool = true) -> Env {
        Env(authenticated: true, zoneRule: .zone(expected), detectedZone: detected,
            screenCaptured: screenCaptured, sessionStale: sessionStale,
            lockedOut: lockedOut, injected: injected, postureObserved: postureObserved)
    }

    // A trusted, in-zone session with fresh, OBSERVED posture → allow.
    func testTrustedContextAllows() {
        let r = DecisionEngine.evaluate(SignalContext.signals(env()))
        XCTAssertEqual(r.outcome, .allow)
        XCTAssertTrue(r.reasonCodes.contains("IDENTITY_AND_POSTURE_TRUSTED"))
    }

    // Negative control for the fail-closed posture gate: an authenticated,
    // in-zone session whose posture was NEVER positively sourced must NOT get
    // the base allow evidence — absence of observation is not observed-good.
    func testUnobservedPostureFailsClosed() {
        let r = DecisionEngine.evaluate(SignalContext.signals(env(postureObserved: false)))
        XCTAssertNotEqual(r.outcome, .allow)
        // Pin the CAUSE, not only the non-allow: neither base-trust reason may be
        // present when posture was never sourced (a step_up, restrict or deny that
        // still carried IDENTITY_AND_POSTURE_TRUSTED would have satisfied the line above).
        XCTAssertFalse(r.reasonCodes.contains("IDENTITY_AND_POSTURE_TRUSTED"))
        XCTAssertFalse(r.reasonCodes.contains("APPLE_DECLARED_STATE_TRUSTED"))
    }

    // Stale posture (real freshness OR injected) → step_up.
    func testStalePostureStepsUp() {
        XCTAssertEqual(DecisionEngine.evaluate(SignalContext.signals(env(sessionStale: true))).outcome, .step_up)
        XCTAssertEqual(DecisionEngine.evaluate(SignalContext.signals(env(injected: ["stale"]))).outcome, .step_up)
    }

    // Injected non-compliance → restrict.
    func testNonCompliantRestricts() {
        let r = DecisionEngine.evaluate(SignalContext.signals(env(injected: ["non_compliant"])))
        XCTAssertEqual(r.outcome, .restrict)
        XCTAssertTrue(r.reasonCodes.contains("DEVICE_NON_COMPLIANT"))
    }

    // Active screen recording maps to a high security risk → restrict.
    func testScreenCaptureRestricts() {
        let r = DecisionEngine.evaluate(SignalContext.signals(env(screenCaptured: true)))
        XCTAssertEqual(r.outcome, .restrict)
        XCTAssertTrue(r.reasonCodes.contains("SECURITY_RISK_ESCALATION"))
    }

    // Lockout or injected security risk → restrict.
    func testSecurityRiskRestricts() {
        XCTAssertEqual(DecisionEngine.evaluate(SignalContext.signals(env(lockedOut: true))).outcome, .restrict)
        XCTAssertEqual(DecisionEngine.evaluate(SignalContext.signals(env(injected: ["security_risk"]))).outcome, .restrict)
    }

    // MARK: - Zone pre-gate

    func testLocationGate() {
        XCTAssertFalse(LocationGate.denied(expected: "clinic", detected: "clinic"))
        XCTAssertTrue(LocationGate.denied(expected: "clinic", detected: "warehouse"))
        XCTAssertTrue(LocationGate.denied(expected: "clinic", detected: nil))
        XCTAssertTrue(LocationGate.denied(expected: "clinic", detected: ""))
    }

    // MARK: - AccessDecision composition

    /// A stub that records whether it was consulted, so we can prove the zone
    /// pre-gate short-circuits BEFORE any decision service is called.
    private final class SpyService: DecisionService {
        var called = false
        let result: DecisionResult
        init(_ result: DecisionResult) { self.result = result }
        func evaluate(_ request: AppDecisionRequest) async throws -> DecisionResult {
            called = true
            return result
        }
    }

    func testAccessDeniedOnZoneMismatchWithoutCallingService() async {
        let spy = SpyService(DecisionResult(outcome: .allow, reasonCodes: [], explanation: "", source: .onDevice))
        let r = await AccessDecision.evaluate(
            env(expected: "clinic", detected: "warehouse"),
            integration: AppWorkflows.emrChart,
            identityRef: "op", device: named, via: spy)
        XCTAssertEqual(r.outcome, .deny)
        XCTAssertTrue(r.reasonCodes.contains("ZONE_MISMATCH"))
        XCTAssertFalse(spy.called, "zone deny must short-circuit before the decision service")
    }

    func testAccessUnknownZoneDenies() async {
        let spy = SpyService(DecisionResult(outcome: .allow, reasonCodes: [], explanation: "", source: .onDevice))
        let r = await AccessDecision.evaluate(
            env(expected: "clinic", detected: nil),
            integration: AppWorkflows.emrChart,
            identityRef: "op", device: named, via: spy)
        XCTAssertEqual(r.outcome, .deny)
        XCTAssertTrue(r.reasonCodes.contains("ZONE_UNKNOWN"))
        XCTAssertFalse(spy.called)
    }

    func testAccessDelegatesToServiceWhenInZone() async {
        let spy = SpyService(DecisionResult(outcome: .allow, reasonCodes: ["X"], explanation: "", source: .onDevice))
        let r = await AccessDecision.evaluate(
            env(expected: "clinic", detected: "clinic"),
            integration: AppWorkflows.emrChart,
            identityRef: "op", device: named, via: spy)
        XCTAssertTrue(spy.called, "in-zone sessions defer to the decision service")
        XCTAssertEqual(r.outcome, .allow)
    }

    // MARK: - What a real phone knows (no zone source, no posture source)

    private func realPhone(_ rule: ZoneRule, screenCaptured: Bool = false, stale: Bool = false,
                           locked: Bool = false, authenticated: Bool = true) -> Env {
        Env(authenticated: authenticated, zoneRule: rule, detectedZone: nil,
            screenCaptured: screenCaptured, sessionStale: stale, lockedOut: locked)
    }

    private func ask(_ ctx: Env, _ answer: DecisionResult, device: DeviceName? = nil) async -> (DecisionResult, asked: Bool) {
        let spy = SpyService(answer)
        let r = await AccessDecision.evaluate(ctx, integration: AppWorkflows.emrChart,
                                              identityRef: "op", device: device ?? named, via: spy)
        return (r, spy.called)
    }

    private func server(_ outcome: AppWorkflows.DecisionOutcome = .allow, id: String? = "dec_1", live: Bool = true,
                        source: DecisionSource = .controlPlane) -> DecisionResult {
        DecisionResult(outcome: outcome, reasonCodes: ["S"], explanation: "", source: source, decisionId: id, restsOnLiveRead: live)
    }

    func testZoneRuleIsDeclaredNeverMissing() {
        let named: [(String, ZoneRule)] = [("none", .declaredNone), ("ward-4", .zone("ward-4")), ("None", .zone("None")), (" none", .zone(" none")),
                                           ("", .notDeclared), ("  ", .notDeclared)]
        for (text, want) in named {
            XCTAssertEqual(ZoneRule.read(managed: ["ExpectedZone": text], environment: [:]), want, "managed '\(text)'")
            XCTAssertEqual(ZoneRule.read(managed: nil, environment: ["EXPECTED_ZONE": text]), want, "environment '\(text)'")
        }
        XCTAssertEqual(ZoneRule.read(managed: nil, environment: [:]), .notDeclared)
        for wrong in [7, false, ["none"], ["none": true]] as [Any] {
            XCTAssertEqual(ZoneRule.read(managed: ["ExpectedZone": wrong], environment: [:]), .notDeclared, "\(wrong)")
        }
        // Managed settings answer alone, also when they are silent.
        XCTAssertEqual(ZoneRule.read(managed: [:], environment: ["EXPECTED_ZONE": "none"]), .notDeclared)
        XCTAssertEqual(ZoneRule.read(managed: ["ExpectedZone": "ward-4"], environment: ["EXPECTED_ZONE": "none"]), .zone("ward-4"))
    }

    func testDeviceNameFromOutside() {
        func read(_ m: [String: Any]?, _ e: [String: String] = [:]) -> DeviceName { DeviceName.read(managed: m, environment: e, own: "own-id") }
        let own = DeviceName(ref: "own-id", givenFromOutside: false)
        XCTAssertEqual(read(["DeviceRef": " d-1 "]), DeviceName(ref: "d-1", givenFromOutside: true))
        XCTAssertEqual(read(nil, ["DEVICE_REF": "d-2"]), DeviceName(ref: "d-2", givenFromOutside: true))
        for m in [[:], ["DeviceRef": ""], ["DeviceRef": 7], ["DeviceRef": "{{deviceid}}"], ["DeviceRef": "$DEVICE"],
                  ["DeviceRef": "%deviceid%"], ["DeviceRef": "<device id>"], ["DeviceRef": "[id]"]] as [[String: Any]] {
            XCTAssertEqual(read(m, ["DEVICE_REF": "d-2"]), own, "\(m)")
        }
        XCTAssertEqual(read(nil), own)
    }

    // A launch argument that carries the managed dictionary wins over the delivered one in iOS.
    // Here it has to be worth nothing, and not open the way to the environment either.
    func testALaunchArgumentIsNotTheManagementSystem() throws {
        let suite = "launch-argument-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func settings() -> [String: Any]? {
            ManagedSettings.read(arguments: defaults.volatileDomain(forName: UserDefaults.argumentDomain),
                                 found: defaults.dictionary(forKey: ManagedSettings.key))
        }
        let outside = ["EXPECTED_ZONE": "none", "DEVICE_REF": "chosen"]
        XCTAssertNil(settings(), "no management system")

        defaults.set(["ExpectedZone": "ward-4", "DeviceRef": "phone-1"], forKey: ManagedSettings.key)
        XCTAssertEqual(ZoneRule.read(managed: settings(), environment: outside), .zone("ward-4"))

        let before = defaults.volatileDomain(forName: UserDefaults.argumentDomain)
        defer { defaults.setVolatileDomain(before, forName: UserDefaults.argumentDomain) }
        for argument in [["ExpectedZone": "none", "DeviceRef": "chosen"], [String: String](), "text"] as [Any] {
            defaults.setVolatileDomain([ManagedSettings.key: argument], forName: UserDefaults.argumentDomain)
            let read = settings()
            XCTAssertEqual(read?.count, 0, "managed, with nothing set: \(argument)")
            XCTAssertEqual(ZoneRule.read(managed: read, environment: outside), .notDeclared, "\(argument)")
            XCTAssertEqual(DeviceName.read(managed: read, environment: outside, own: "own-id"),
                           DeviceName(ref: "own-id", givenFromOutside: false), "\(argument)")
        }
    }

    // The three answers of the zone rule on a real phone, and that only `none` asks the server.
    func testRealPhoneZoneRule() async {
        let (missing, askedMissing) = await ask(realPhone(.notDeclared), server())
        XCTAssertEqual(missing.outcome, .deny)
        XCTAssertEqual(missing.reasonCodes, ["ZONE_RULE_NOT_DECLARED"])
        XCTAssertTrue(missing.explanation.contains("ExpectedZone"), missing.explanation)
        XCTAssertFalse(askedMissing)
        let (zone, askedZone) = await ask(realPhone(.zone("ward-4")), server())
        XCTAssertEqual(zone.reasonCodes, ["ZONE_UNKNOWN"])
        XCTAssertFalse(askedZone)
        let (none, askedNone) = await ask(realPhone(.declaredNone), server())
        XCTAssertEqual(none.outcome, .allow)
        XCTAssertEqual(none.decisionId, "dec_1")
        XCTAssertTrue(askedNone)
    }

    // The extra step falls away only when every condition holds, and comes back when one is missing.
    func testTheStepStaysUnlessTheServerReadThisPhoneLive() async {
        let invented = DeviceName(ref: "own-id", givenFromOutside: false)
        let stays: [(String, DecisionResult, DeviceName)] = [
            ("not a live read", server(live: false), named), ("no decision number", server(id: nil), named),
            ("a name the app made up", server(), invented)]
        for (why, answer, device) in stays {
            let (r, _) = await ask(realPhone(.declaredNone), answer, device: device)
            XCTAssertEqual(r.outcome, .step_up, why)
            XCTAssertTrue(r.reasonCodes.contains("LOCAL_RISK_CLAMP"), why)
        }
        for outcome in [AppWorkflows.DecisionOutcome.step_up, .restrict, .deny] {
            let (r, _) = await ask(realPhone(.declaredNone), server(outcome))
            XCTAssertEqual(r.outcome, outcome, "a server's refusal is never loosened")
        }
    }

    // What the phone does see still tightens a server's live allow.
    func testEachReadingOfThePhoneStillTightens() async {
        let seen: [(String, Env, AppWorkflows.DecisionOutcome)] = [
            ("screen recording", realPhone(.declaredNone, screenCaptured: true), .restrict),
            ("an old session", realPhone(.declaredNone, stale: true), .step_up),
            ("a lockout", realPhone(.declaredNone, locked: true), .restrict)]
        for (why, ctx, want) in seen {
            let (r, _) = await ask(ctx, server())
            XCTAssertEqual(r.outcome, want, why)
        }
        let (nobody, _) = await ask(realPhone(.declaredNone, authenticated: false), server())
        XCTAssertNotEqual(nobody.outcome, .allow, "nobody signed in")
    }
}
