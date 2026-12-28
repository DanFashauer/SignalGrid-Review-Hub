import XCTest
import SignalGridMobileCore
@testable import WardlinkState

private struct FixedAnswer: StepUpAuthenticating {
    let outcome: StepUpOutcome
    func challenge(reason: StepUpReason) async -> StepUpOutcome { outcome }
}

private func action(_ disposition: AppActionDisposition, sensitive: Bool = false) -> AppActionPlan {
    AppActionPlan(key: "fixture-action", label: "Fixture action", riskTier: .critical, sensitive: sensitive,
                  disposition: disposition, requiresConfirmation: false, reason: "fixture")
}

@MainActor
final class StepUpTests: XCTestCase {
    func testUnverifiedStepUpNeverAppliesTheAction() async {
        for outcome in [StepUpOutcome.refused("cancelled"), .unavailable("no passcode")] {
            for sensitive in [false, true] {
                let model = WardlinkModel(authenticator: FixedAnswer(outcome: outcome))
                await model.perform(action(.stepUp, sensitive: sensitive))
                XCTAssertTrue(model.appliedActionKeys.isEmpty, "\(outcome)")
                XCTAssertNil(model.pendingConfirmation, "\(outcome)")
                XCTAssertNil(model.pendingStepUp, "\(outcome)")
            }
        }
    }

    func testVerifiedStepUpAppliesTheAction() async {
        let model = WardlinkModel(authenticator: FixedAnswer(outcome: .satisfied))
        await model.perform(action(.stepUp))
        XCTAssertEqual(model.appliedActionKeys, ["fixture-action"])
    }

    func testBlockedActionIsNeverMarkedDone() async {
        let model = WardlinkModel(authenticator: FixedAnswer(outcome: .satisfied))
        await model.perform(action(.blocked))
        model.confirmPendingAction()
        XCTAssertTrue(model.appliedActionKeys.isEmpty)
        XCTAssertNotNil(model.hostMessage)
    }
}
