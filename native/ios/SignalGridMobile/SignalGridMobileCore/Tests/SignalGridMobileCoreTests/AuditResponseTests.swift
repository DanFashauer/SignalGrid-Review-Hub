import Foundation
import XCTest
@testable import SignalGridMobileCore

final class AuditResponseTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<7 { root.deleteLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("fixtures/audit-response-conformance.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testDecodesSharedDurableDisplayEventAndChain() throws {
        let fixture = try vectors()
        var event = try XCTUnwrap(fixture["event"] as? [String: Any])
        event["ledgerRecord"] = fixture["record"]
        let data = try JSONSerialization.data(withJSONObject: [
            "events": [event], "chain": fixture["durableChain"]!, "source": "durable"
        ])
        let response = try JSONDecoder().decode(AuditResponse.self, from: data)
        XCTAssertEqual(response.events.count, 1)
        XCTAssertEqual(response.events[0].digest, "exact-record-hash")
        XCTAssertEqual(response.events[0].actor, "user:fixture_operator")
        XCTAssertEqual(response.events[0].digestScope, "global-ledger")
        XCTAssertNotNil(response.events[0].ledgerRecord)
        XCTAssertEqual(response.chain.eventCount, 3)
        XCTAssertTrue(response.chain.valid)
        XCTAssertTrue(response.chain.isFullyVerified)
        XCTAssertEqual(response.chain.scope, "global-ledger")
        XCTAssertEqual(response.chain.verificationLabel, "Chain verified")
    }

    func testPartialMemoryHistoryIsRetainedThroughDecoding() throws {
        let fixture = try vectors()
        let data = try JSONSerialization.data(withJSONObject: fixture["partialMemoryChain"]!)
        let chain = try JSONDecoder().decode(AuditChain.self, from: data)
        let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(chain)) as? [String: Any])
        XCTAssertEqual(encoded["truncated"] as? Bool, true, "a retained-window check must not become whole-history verification")
        XCTAssertEqual(encoded["evictedCount"] as? Int, 6)
        XCTAssertFalse(chain.isFullyVerified)
        XCTAssertEqual(chain.verificationLabel, "Partially verified")
    }

    func testAbsentCompletenessIsNeverEncodedAsComplete() throws {
        let chain = try JSONDecoder().decode(AuditChain.self, from: Data(#"{"valid":true,"length":2}"#.utf8))
        let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(chain)) as? [String: Any])
        XCTAssertNil(encoded["truncated"], "unknown coverage must not manufacture an eviction or full check")
        XCTAssertFalse(chain.isFullyVerified)
        XCTAssertEqual(chain.verificationLabel, "Partially verified")
        XCTAssertTrue(chain.coverageDescription.contains("unreported"))
    }

    func testMalformedOrConflictingVerificationNeverBecomesGreen() throws {
        for body in [
            #"{"valid":true,"ok":false,"length":2,"count":2,"truncated":false}"#,
            #"{"valid":true,"length":-1,"truncated":false}"#,
            #"{"valid":true,"length":2,"brokenAtSeq":1,"truncated":false}"#,
            #"{"valid":true,"length":2,"truncated":false,"evictedCount":6}"#,
            #"{"ok":false,"count":2,"brokenAtIndex":2,"truncated":false}"#
        ] {
            XCTAssertThrowsError(try JSONDecoder().decode(AuditChain.self, from: Data(body.utf8)), body)
        }
    }

    func testGlobalBreakIndexIsNotATenantSequence() throws {
        let data = Data(#"{"ok":false,"count":8,"brokenAtIndex":4,"truncated":false,"scope":"global-ledger"}"#.utf8)
        let chain = try JSONDecoder().decode(AuditChain.self, from: data)
        XCTAssertEqual(chain.firstInvalidLedgerIndex, 4)
        XCTAssertNil(chain.firstInvalidSequence)
        XCTAssertFalse(chain.isFullyVerified)
        XCTAssertEqual(chain.verificationLabel, "Chain invalid")
    }
}
