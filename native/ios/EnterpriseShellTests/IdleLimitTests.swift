import XCTest
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

final class IdleLimitTests: XCTestCase {
    private let fiveMinutes: TimeInterval = 300

    /// A session whose person last touched the phone at second 1000.
    private func session(limit: TimeInterval = 300) -> IdleLimit {
        var idle = IdleLimit()
        idle.start(limit: limit, now: 1000)
        return idle
    }

    func testAPhoneThatSleptPastTheLimitIsOver() {
        XCTAssertEqual(session().remaining(now: 1000 + 3600), 0)
    }

    func testTheLimitItselfIsOverAndJustBeforeItIsNot() {
        XCTAssertEqual(session().remaining(now: 1000 + 299), 1)
        XCTAssertEqual(session().remaining(now: 1000 + 300), 0)
    }

    func testTheFirstTouchAfterTheLimitDoesNotBringTheSessionBack() {
        var idle = session()
        XCTAssertFalse(idle.touch(now: 1000 + 3600))
        XCTAssertEqual(idle.remaining(now: 1000 + 3601), 0)
        XCTAssertFalse(idle.touch(now: 1000 + 3602), "a second touch must not either")
    }

    func testATouchWithinTheLimitStartsItAgain() {
        var idle = session()
        XCTAssertTrue(idle.touch(now: 1000 + 200))
        XCTAssertEqual(idle.remaining(now: 1000 + 400), 100)
        XCTAssertEqual(idle.remaining(now: 1000 + 500), 0)
    }

    /// A badge tap at second 1000, the phone put away, the sign-in done only later.
    func testASignInLeftHalfDoneOpensNoSession() {
        var idle = session()
        XCTAssertFalse(idle.signedIn(limit: 8, now: 1000 + 16))
        XCTAssertEqual(idle.remaining(now: 1000 + 16), 0)
        var unknown = session()
        XCTAssertFalse(unknown.signedIn(limit: .nan, now: 1001))
        var noTap = IdleLimit()
        XCTAssertFalse(noTap.signedIn(limit: 300, now: 1001))
    }

    func testAnOrdinarySignInOpensWithThePersonsOwnLimit() {
        var idle = session()
        XCTAssertTrue(idle.signedIn(limit: 8, now: 1000 + 3))
        XCTAssertEqual(idle.remaining(now: 1000 + 3), 8)
    }

    func testEveryUnknownEndsTheSession() {
        XCTAssertEqual(IdleLimit().remaining(now: 1000), 0, "no session")
        XCTAssertEqual(session().remaining(now: nil), 0, "no clock")
        XCTAssertEqual(session().remaining(now: 999), 0, "a clock that went backwards")
        XCTAssertEqual(session().remaining(now: .nan), 0)
        for limit in [0, -1, TimeInterval.nan, .infinity] {
            XCTAssertEqual(session(limit: limit).remaining(now: 1000), 0, "limit \(limit)")
        }
        var noStart = IdleLimit()
        noStart.start(limit: fiveMinutes, now: nil)
        XCTAssertEqual(noStart.remaining(now: 1000), 0, "no time of the last touch")
        var ended = session()
        ended.stop()
        XCTAssertFalse(ended.touch(now: 1001), "a stopped session")
    }

    #if canImport(Darwin)
    func testTheClockRuns() throws {
        let first = try XCTUnwrap(IdleLimit.now())
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(IdleLimit.now()) - first, 0.05)
    }
    #endif
}
