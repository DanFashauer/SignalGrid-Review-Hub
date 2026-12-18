import XCTest

// In Xcode these sources are compiled directly into the test bundle (see
// `EnterpriseShellTests` in ../project.yml), so there is no module to import. Under
// SwiftPM (../Package.swift) the same files are a library, and this brings it in.
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// Slice 1 of #49: the pure pin decision. A configured pin must never fall back to
/// an unpinned connection — switched on with nothing valid to pin to is a refusal.
final class CertificatePinningTests: XCTestCase {
    // Two distinct valid pins: base64 of 32 bytes each.
    private let pinA = Data(repeating: 0xAA, count: 32).base64EncodedString()
    private let pinB = Data(repeating: 0xBB, count: 32).base64EncodedString()

    private func isMisconfigured(_ c: PinningConfig) -> Bool {
        if case .misconfigured = c { return true }
        return false
    }

    func testDisabledUnlessExactlyTrue() {
        XCTAssertEqual(CertificatePinning.config(environment: [:]), .disabled)
        XCTAssertEqual(CertificatePinning.config(environment: ["CERT_PINNING_ENABLED": "false", "CERT_HASHES": pinA]), .disabled)
        XCTAssertEqual(CertificatePinning.config(environment: ["CERT_PINNING_ENABLED": "TRUE", "CERT_HASHES": pinA]), .disabled)
    }

    func testEnabledWithoutAValidPinIsMisconfigured() {
        let short = Data(repeating: 0x01, count: 16).base64EncodedString()
        let cases: [String?] = [nil, "", " , ", "not-base64", short, "\(pinA),not-base64"]
        for hashes in cases {
            var env = ["CERT_PINNING_ENABLED": "true"]
            if let hashes { env["CERT_HASHES"] = hashes }
            XCTAssertTrue(isMisconfigured(CertificatePinning.config(environment: env)), "hashes=\(String(describing: hashes))")
        }
    }

    func testMisconfiguredReasonNeverEchoesTheEntry() {
        let c = CertificatePinning.config(environment: ["CERT_PINNING_ENABLED": "true", "CERT_HASHES": "not-base64"])
        guard case .misconfigured(let why) = c else { return XCTFail("expected misconfigured, got \(c)") }
        XCTAssertFalse(why.contains("not-base64"))
    }

    func testTwoValidPinsAreEnforced() {
        let c = CertificatePinning.config(environment: ["CERT_PINNING_ENABLED": "true", "CERT_HASHES": "\(pinA), \(pinB)"])
        XCTAssertEqual(c, .enforced([pinA, pinB]))
    }

    func testSha256Base64KnownVector() {
        XCTAssertEqual(CertificatePinning.sha256Base64(Data("abc".utf8)), "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=")
    }

    func testAllows() {
        let certA = Data("leaf".utf8), certB = Data("intermediate".utf8)
        let pinOfB = CertificatePinning.sha256Base64(certB)
        XCTAssertTrue(CertificatePinning.allows(.disabled, chain: []))
        XCTAssertFalse(CertificatePinning.allows(.misconfigured("x"), chain: [certA]))
        XCTAssertFalse(CertificatePinning.allows(.enforced([pinOfB]), chain: []))
        XCTAssertFalse(CertificatePinning.allows(.enforced([pinA]), chain: [certA, certB]))
        XCTAssertTrue(CertificatePinning.allows(.enforced([pinOfB]), chain: [certA, certB]))
    }
}
