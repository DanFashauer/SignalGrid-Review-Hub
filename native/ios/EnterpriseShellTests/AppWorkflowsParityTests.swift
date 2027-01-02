import XCTest

#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// Replays every TypeScript plan in `native/shared/app-workflows-vectors.json`
/// through the Swift port (`AppWorkflows`) and asserts the same mode, summary and
/// per-action disposition / confirmation / reason. Read-only use of the port: a
/// mismatch is a finding about the port, never a reason to edit a vector.
/// Simulator-only logic test; it says nothing about on-device behaviour.
final class AppWorkflowsParityTests: XCTestCase {

    private static let vectorsRelativePath = "shared/app-workflows-vectors.json"

    private func loadDoc(file: StaticString = #filePath) throws -> [String: Any] {
        let here = URL(fileURLWithPath: "\(file)")
        let nativeRoot = here.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let url = nativeRoot.appendingPathComponent(Self.vectorsRelativePath)
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
        return try XCTUnwrap(root, "could not read \(url.path)")
    }

    private func integrations(_ doc: [String: Any]) throws -> [String: AppWorkflows.AppIntegration] {
        let table = try XCTUnwrap(doc["integrations"] as? [[String: Any]])
        var out: [String: AppWorkflows.AppIntegration] = [:]
        for i in table {
            let actions = (i["actions"] as? [[String: Any]] ?? []).map { a in
                AppWorkflows.AppAction(
                    a["key"] as? String ?? "", a["label"] as? String ?? "",
                    AppWorkflows.AppRiskTier(rawValue: a["riskTier"] as? String ?? "") ?? .standard,
                    sensitive: a["sensitive"] as? Bool, gated: a["gatedByStepUp"] as? Bool)
            }
            let id = i["id"] as? String ?? ""
            out[id] = AppWorkflows.AppIntegration(
                id: id, name: i["name"] as? String ?? "", category: i["category"] as? String ?? "",
                vertical: i["vertical"] as? String ?? "", workflowKey: i["workflowKey"] as? String ?? "",
                actions: actions)
        }
        return out
    }

    private func row(_ a: AppWorkflows.AppActionPlan) -> [String] {
        [a.key, a.disposition.rawValue, a.requiresConfirmation ? "true" : "false", a.reason]
    }

    private func expectedRow(_ r: [Any]) -> [String] {
        [r[0] as? String ?? "", r[1] as? String ?? "", (r[2] as? Bool) == true ? "true" : "false", r[3] as? String ?? ""]
    }

    func testVectorFloorIsSatisfied() throws {
        let doc = try loadDoc()
        let cases = try XCTUnwrap(doc["cases"] as? [[String: Any]])
        let requires = try XCTUnwrap(doc["requires"] as? [String: Any])
        XCTAssertGreaterThanOrEqual(cases.count, requires["minCases"] as? Int ?? Int.max, "below the file's own floor")
        let fns = Set(cases.compactMap { $0["fn"] as? String })
        for f in requires["functionsPresent"] as? [String] ?? [] { XCTAssertTrue(fns.contains(f), "no case exercises \(f)") }
        let outcomes = Set(cases.compactMap { $0["outcome"] as? String })
        for o in requires["outcomesPresent"] as? [String] ?? [] { XCTAssertTrue(outcomes.contains(o), "no case exercises outcome \(o)") }
    }

    func testEveryTypeScriptPlanEqualsTheSwiftPlan() throws {
        let doc = try loadDoc()
        let byId = try integrations(doc)
        let cases = try XCTUnwrap(doc["cases"] as? [[String: Any]])
        XCTAssertFalse(cases.isEmpty, "no cases loaded")

        for (index, c) in cases.enumerated() {
            let id = c["id"] as? String ?? "case[\(index)]"
            guard let integration = byId[c["integrationId"] as? String ?? ""],
                  let outcome = AppWorkflows.DecisionOutcome(rawValue: c["outcome"] as? String ?? "") else {
                XCTFail("\(id): unknown integration or outcome"); continue
            }
            var input = AppWorkflows.AppPlanInput(
                integration: integration, outcome: outcome,
                reasonCodes: c["reasonCodes"] as? [String] ?? [],
                confirmedActionKeys: c["confirmedActionKeys"] as? [String] ?? [])
            input.stepUpSatisfiedActionKeys = c["stepUpSatisfiedActionKeys"] as? [String] ?? []
            let expect = c["expect"] as? [String: Any] ?? [:]

            switch c["fn"] as? String {
            case "gateAppAction":
                let got = AppWorkflows.gateAppAction(input, c["actionKey"] as? String ?? "")
                let want = expect["action"] as? [Any]
                XCTAssertEqual(got.map(row), want.map(expectedRow), "\(id): gated action")
            case "planAppSession", "completeAppStepUp":
                let plan = c["fn"] as? String == "completeAppStepUp"
                    ? AppWorkflows.completeAppStepUp(input) : AppWorkflows.planAppSession(input)
                XCTAssertEqual(plan.mode.rawValue, expect["mode"] as? String, "\(id): mode")
                XCTAssertEqual(plan.summary, expect["summary"] as? String, "\(id): summary")
                XCTAssertEqual(plan.actions.map(row), (expect["actions"] as? [[Any]] ?? []).map(expectedRow), "\(id): actions")
            default:
                XCTFail("\(id): unknown fn")
            }
        }
    }
}
