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
        XCTAssertEqual(manager.lastTapOutcome, "taken")
    }

    func testTapThatLeadsNowhereIsNotCalledTaken() async throws {
        manager.transition(to: .enrolling)
        try await expect("enrolling") { self.manager.currentState == .enrolling }
        manager.handleBadgeTap("04A3F292")
        XCTAssertEqual(manager.lastTapOutcome, "ignored")
        try await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertEqual(manager.currentState, .enrolling)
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

    /// The whole way of a keyboard reader: keys in, its own length check, its failure callback.
    func testBadgeThatTheReaderCannotReadShowsItsMessage() async throws {
        let reader = KeyboardWedgeBadgeReaderProvider()
        reader.delegate = manager
        reader.setup()
        defer { reader.teardown() }
        let screen = LockedIdleModel()

        manager.onBadgeScanned("") // a known outcome to start from
        try await expect("no first message") { screen.message != nil }
        screen.message = nil
        press(0x28, "\n")
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNil(screen.message, "an Enter alone is no badge")

        press(0x1E, "1")
        press(0x28, "\n")
        try await expect("no message on the screen") { screen.message != nil }
        XCTAssertEqual(screen.message, SessionError.invalidBadgeFormat.localizedDescription)
        XCTAssertEqual(manager.lastTapOutcome, "refused")
        XCTAssertEqual(manager.currentState, .lockedIdle)
    }

    /// The reader throws a badge away when its Enter comes late, as on a busy phone.
    func testBadgeWhoseEnterComesLateShowsItsMessage() async throws {
        let reader = KeyboardWedgeBadgeReaderProvider()
        reader.delegate = manager
        reader.setup()
        defer { reader.teardown() }
        let screen = LockedIdleModel()

        press(0x1E, "04A3F291")
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNil(screen.message)
        press(0x28, "\n")
        try await expect("no message on the screen") { screen.message != nil }
        XCTAssertEqual(manager.lastTapOutcome, "refused")
        XCTAssertEqual(manager.currentState, .lockedIdle)

        // Nothing of it is left for the next Enter.
        screen.message = nil
        press(0x28, "\n")
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNil(screen.message)
    }

    func testReaderThatLostItsConnectionIsNoRefusedBadge() async throws {
        let screen = LockedIdleModel()
        let reader = KeyboardWedgeBadgeReaderProvider()
        manager.badgeReader(reader, didFailWithError: BadgeReaderProviderError.notConnected)
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNil(screen.message)
        manager.badgeReader(reader, didFailWithError: BadgeReaderError.invalidDataFormat)
        try await expect("no message on the screen") { screen.message != nil }
    }

    private func press(_ key: UInt16, _ characters: String) {
        NotificationCenter.default.post(name: .badgeReaderKeyboardInput, object: nil,
                                        userInfo: ["keyCode": key, "characters": characters])
    }
}
#endif
