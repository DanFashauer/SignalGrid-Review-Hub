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
}
