import XCTest

#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// The Swift twin of the custody guard (DR-066), held to the same cases as the TypeScript
/// side. The file is read by path, not bundled, so the two cannot drift onto two copies.
final class CustodyAllowTests: XCTestCase {

    private typealias Signal = DecisionEngine.Signal

    private func loadCases(file: StaticString = #filePath) throws -> [[String: Any]] {
        let native = URL(fileURLWithPath: "\(file)")
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: native.appendingPathComponent("shared/custody-allow-vectors.json"))
        let root = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        return try XCTUnwrap(root?["cases"] as? [[String: Any]])
    }

    /// The engine's signals carry text only and write a true boolean as "true". A number
    /// has no text form here, so it is left out, which is what an unreadable value means.
    private func signals(_ raw: [[String: Any]]) -> [Signal] {
        raw.map { entry in
            let attributes = (entry["attributes"] as? [String: Any] ?? [:]).compactMapValues { value -> String? in
                if let text = value as? String { return text }
                guard CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() else { return nil }
                return (value as? Bool) == true ? "true" : "false"
            }
            return Signal(entry["type"] as? String ?? "", attributes: attributes)
        }
    }

    func testEveryVectorMatches() throws {
        let cases = try loadCases()
        XCTAssertGreaterThanOrEqual(cases.count, 19)
        var keptAllow = 0, lostAllow = 0
        for c in cases {
            let id = try XCTUnwrap(c["id"] as? String)
            let engine = try XCTUnwrap(c["engineOutcomes"] as? [String])
            let expected = try XCTUnwrap(c["expectOutcomes"] as? [String])
            let gate: AppWorkflows.DecisionOutcome = engine.contains("restrict") ? .restrict
                : engine.contains("allow") ? .allow : .step_up
            let result = CustodyAllow.guardCustody(
                signals(try XCTUnwrap(c["signals"] as? [[String: Any]])),
                DecisionEngine.Result(outcome: gate, reasonCodes: try XCTUnwrap(c["engineReasonCodes"] as? [String]),
                                      explanation: "", allOutcomes: engine))
            XCTAssertEqual(result.allOutcomes, expected, id)
            XCTAssertEqual(result.reasonCodes, try XCTUnwrap(c["expectReasonCodes"] as? [String]), id)
            XCTAssertEqual(result.outcome == .allow, expected.contains("allow"), id)
            if gate == .restrict { XCTAssertEqual(result.outcome, .restrict, id) }
            if expected.contains("allow") { keptAllow += 1 } else if engine.contains("allow") { lostAllow += 1 }
        }
        XCTAssertGreaterThan(keptAllow, 0)
        XCTAssertGreaterThan(lostAllow, 0)
    }

    /// The path the app uses, not only the guard: the bare engine allows all of these.
    func testLocalServiceAppliesTheGuard() async throws {
        func evaluate(_ extra: [Signal]) async throws -> DecisionResult {
            let all = [Signal.authenticated, .postureObserved] + extra
            XCTAssertEqual(DecisionEngine.evaluate(all).outcome, .allow)
            return try await LocalDecisionService().evaluate(
                AppDecisionRequest(integrationId: "i", identityRef: "u", deviceRef: "d", localSignals: all))
        }
        let undock = Signal("dock.device_undocked", attributes: ["deviceRef": "a"])
        func session(_ attributes: [String: String]) -> Signal { Signal("workflow.assignment_changed", attributes: attributes) }

        let claimed = try await evaluate([undock, session(["active": "true", "deviceRef": "a"])])
        XCTAssertEqual(claimed.outcome, .allow)

        for unclaimed in [[undock], [undock, session(["active": "true", "deviceRef": "b"])], [undock, session(["active": "true"])]] {
            let result = try await evaluate(unclaimed)
            XCTAssertEqual(result.outcome, .step_up)
            XCTAssertEqual(result.reasonCodes, ["CUSTODY_EXCEPTION"])
        }
    }
}
