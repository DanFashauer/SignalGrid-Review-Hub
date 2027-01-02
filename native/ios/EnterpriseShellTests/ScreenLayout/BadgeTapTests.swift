#if SCREEN_LAYOUT_TESTS && targetEnvironment(simulator)
import XCTest
import UIKit
@testable import EnterpriseShell

/// Taps on the lock screen before anything else has settled. No sign-in starts here: the step
/// after a captured badge belongs to the badge screen, which these tests never show.
@MainActor
final class BadgeTapTests: XCTestCase {
    private var manager: SessionStateManager { .shared }

    override func setUp() async throws {
        try await backToLocked()
    }

    override func tearDown() async throws {
        try await backToLocked()
    }

    private func backToLocked() async throws {
        if manager.currentState != .lockedIdle { manager.transition(to: .lockedIdle) }
        try await expect("locked") { self.manager.currentState == .lockedIdle }
    }

    private func expect(_ what: String, until done: () -> Bool) async throws {
        for _ in 0..<100 where !done() {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertTrue(done(), what)
    }

    func testTapBeforeTheKioskAnswerIsTaken() async throws {
        try XCTSkipUnless(KioskController.shared.asamProbe == .notAttempted, "iOS has answered already")
        manager.onBadgeScanned("04A3F291")
        try await expect("the badge was not taken") { self.manager.currentState == .badgeCaptured }
        XCTAssertEqual(manager.capturedBadgeId, "04A3F291")
    }

    func testRefusedBadgeShowsItsMessageOnTheOpenScreen() async throws {
        let screen = LockedIdleModel()
        XCTAssertNil(screen.message)
        manager.onBadgeScanned("")
        try await expect("no message on the screen") { screen.message != nil }
        XCTAssertEqual(screen.message, SessionError.invalidBadgeFormat.localizedDescription)
        XCTAssertFalse(screen.messageIsOK)
        XCTAssertEqual(manager.currentState, .lockedIdle)
    }

    func testRefusedBadgeFromTheReaderShowsItsMessageToo() async throws {
        let screen = LockedIdleModel()
        manager.handleBadgeTap("")
        try await expect("no message on the screen") { screen.message != nil }
        XCTAssertEqual(manager.currentState, .lockedIdle)
    }
}
#endif
