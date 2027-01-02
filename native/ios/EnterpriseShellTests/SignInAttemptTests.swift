import XCTest
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

final class SignInAttemptTests: XCTestCase {
    func testAnAnswerCountsOnlyForTheRunningSignIn() {
        var attempt = SignInAttempt()
        XCTAssertFalse(attempt.isRunning(0), "nothing has begun")
        let first = attempt.begin()
        XCTAssertTrue(attempt.isRunning(first))
        attempt.drop()
        XCTAssertFalse(attempt.isRunning(first), "a late answer after the drop")
        let second = attempt.begin()
        XCTAssertFalse(attempt.isRunning(first), "a late answer while the next person signs in")
        XCTAssertTrue(attempt.isRunning(second))
    }

    func testTheBadgeScreensDelayedStepCountsOnlyForItsOwnSignIn() {
        var attempt = SignInAttempt()
        let badge = attempt.begin()
        XCTAssertTrue(attempt.isRunning(badge), "the badge screen is up")
        let authenticating = attempt.begin()
        XCTAssertFalse(attempt.isRunning(badge), "the sign-in has gone on")
        XCTAssertTrue(attempt.isRunning(authenticating))
        attempt.drop()
        let next = attempt.begin()
        XCTAssertFalse(attempt.isRunning(badge), "the next badge is up")
        XCTAssertTrue(attempt.isRunning(next))
    }

    func testAnOlderSignInDoesNotTouchTheKeptOne() {
        let hour = Date(timeIntervalSince1970: 3600), day = Date(timeIntervalSince1970: 86400)
        var kept = KeptSignIn()
        XCTAssertFalse(kept.forget("first"), "nothing is kept")
        kept.keep("first", until: hour)
        kept.keep("second", until: hour)
        XCTAssertFalse(kept.forget("first"), "the first person's sign-out comes late")
        XCTAssertEqual(kept.token, "second")
        kept.renew("first", until: day)
        XCTAssertEqual(kept.expiresAt, hour, "the first person's renewal comes late")
        kept.renew("second", until: day)
        XCTAssertEqual(kept.expiresAt, day)
        XCTAssertTrue(kept.forget("second"))
        XCTAssertNil(kept.token)
        XCTAssertNil(kept.expiresAt)
    }
}
