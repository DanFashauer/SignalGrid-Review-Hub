#if SCREEN_LAYOUT_TESTS && targetEnvironment(simulator)
import XCTest
@testable import EnterpriseShell

/// The badge screen goes on to the sign-in after a second. Not when the phone was left alone
/// for too long in between.
/// No test for the ordinary way here: it would send a sign-in.
@MainActor
final class LeftBadgeScreenTests: XCTestCase {
    private var manager: SessionStateManager { .shared }
    private var seen: [SessionState] = []
    private var observer: NSObjectProtocol?

    override func setUp() async throws {
        try await backToLocked()
        // The news of that step follows a moment after the step.
        try await Task.sleep(nanoseconds: 50_000_000)
        seen = []
        observer = NotificationCenter.default.addObserver(
            forName: .sessionStateDidChange, object: nil, queue: nil) { [weak self] note in
            guard let state = note.userInfo?[SessionStateNotificationKeys.newState] as? SessionState else { return }
            MainActor.assumeIsolated { self?.seen.append(state) }
        }
    }

    override func tearDown() async throws {
        if let observer { NotificationCenter.default.removeObserver(observer) }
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

    func testABadgeScreenLeftTooLongStartsNoSignIn() async throws {
        manager.onBadgeScanned("04A3F291")
        try await expect("the badge was not taken") { self.seen == [.badgeCaptured] }
        BadgeCapturedModel().onAppear()
        manager.leaveTooLong()
        try await expect("nothing followed the badge screen") { self.seen.count > 1 }
        XCTAssertEqual(seen, [.badgeCaptured, .lockedIdle])
        XCTAssertNil(manager.capturedBadgeId)
        XCTAssertNotNil(manager.lastError, "the person is not told to tap again")
    }
}
#endif
