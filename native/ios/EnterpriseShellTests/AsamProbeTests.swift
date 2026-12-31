import XCTest
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// A refused release: was there a lock at all? Only a phone that iOS never locked, and
/// that nothing holds now, may stay without the warning "Device still locked".
final class AsamProbeTests: XCTestCase {

    func testAPhoneThatWasNeverLockedHadNothingToRelease() {
        XCTAssertTrue(AsamProbe.unavailable.hadNothingToRelease(kioskActive: false))
    }

    func testAPhoneThatWasEverLockedKeepsTheWarning() {
        XCTAssertFalse(AsamProbe.engaged.hadNothingToRelease(kioskActive: true))
        XCTAssertFalse(AsamProbe.engaged.hadNothingToRelease(kioskActive: false))
    }

    func testAPhoneHeldByGuidedAccessKeepsTheWarning() {
        XCTAssertFalse(AsamProbe.unavailable.hadNothingToRelease(kioskActive: true))
    }

    func testAnOpenAnswerKeepsTheWarning() {
        XCTAssertFalse(AsamProbe.notAttempted.hadNothingToRelease(kioskActive: false))
        XCTAssertFalse(AsamProbe.notAttempted.hadNothingToRelease(kioskActive: true))
    }
}
