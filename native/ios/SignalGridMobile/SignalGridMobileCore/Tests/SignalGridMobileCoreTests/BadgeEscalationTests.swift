import XCTest
@testable import SignalGridMobileCore

/// Fixed public-safe stored observations, never badge-reader hardware evidence.
final class BadgeEscalationTests: XCTestCase {
    private let now = "2026-07-13T15:00:00.000Z"
    private let device = "ipad-ward-01"

    private func signal(_ id: String, _ binding: String, _ observedAt: String,
                        deviceId: String = "dev_ipad_ward_01",
                        connectorId: String = "conn_northwind_dockbridge") -> NormalizedSignal {
        NormalizedSignal(id: id, tenantId: DemoFixtures.tenant.id, connectorId: connectorId,
                         subjectType: "device", subjectId: deviceId, category: "badge_binding",
                         value: .string(binding), observedAt: observedAt, freshness: .fresh,
                         sourceReference: "fixture:badge-history:\(id)")
    }

    private func failures(_ count: Int) -> [NormalizedSignal] {
        (0..<count).map { signal("failure_\($0)", "absent", String(format: "2026-07-13T14:59:%02d.000Z", $0)) }
    }

    private func evaluate(_ signals: [NormalizedSignal], identity: String = "nurse.compliant") async throws
        -> (EvaluateResult, EvidenceSnapshot) {
        let api = MockSignalGridAPI(fixtureBadgeSignals: signals, fixtureNow: now)
        let result = try await api.evaluate(EvaluateRequest(identityRef: identity, deviceRef: device,
                                                           workflowKey: "clinical-session"))
        let snapshot = try await api.fetchEvidence(decisionId: result.decisionId).snapshot
        return (result, snapshot)
    }

    func testRungsAtBothThresholdBoundaries() async throws {
        // Removing either threshold comparison or changing >= to > must fail.
        for (count, code, outcome, action, rung) in [
            (0, "BADGE_NOT_PRESENT", DecisionOutcome.stepUp, "tap_badge", "retry"),
            (2, "BADGE_NOT_PRESENT", .stepUp, "tap_badge", "retry"),
            (3, "BADGE_RETRY_EXHAUSTED_MFA", .stepUp, "mfa", "mfa"),
            (4, "BADGE_RETRY_EXHAUSTED_MFA", .stepUp, "mfa", "mfa"),
            (5, "BADGE_ISSUES_REAUTH", .restrict, "credentials", "reauth"),
            (6, "BADGE_ISSUES_REAUTH", .restrict, "credentials", "reauth")
        ] {
            let (result, snapshot) = try await evaluate(failures(count))
            XCTAssertEqual(result.reasonCodes, [code], "count=\(count)")
            XCTAssertEqual(result.outcome, outcome, "count=\(count)")
            XCTAssertNotEqual(result.outcome, .allow, "a missing or failing badge never allows")
            let escalation = try XCTUnwrap(snapshot.evidence.badgeEscalation)
            XCTAssertEqual(escalation.failedAttempts, count)
            XCTAssertEqual(escalation.issueCount, count)
            XCTAssertEqual(escalation.requiredAction, action)
            XCTAssertEqual(escalation.rung, rung)
            XCTAssertEqual(escalation.evaluatedAt, now)
            XCTAssertEqual(escalation.windowStartedAt, "2026-07-13T14:45:00.000Z")
            XCTAssertEqual(escalation.settings.badgeRetryLimit, 3)
            XCTAssertEqual(escalation.settings.badgeIssueLimit, 5)
            XCTAssertEqual(escalation.settings.badgeIssueWindow, 900_000)
        }
    }

    func testPresentResetsStoredFailuresAndNextFailureStartsRetry() async throws {
        let reset = signal("reset", "present", "2026-07-13T14:59:20.000Z")
        let (allowed, present) = try await evaluate(failures(5) + [reset])
        XCTAssertEqual(allowed.outcome, .allow)
        XCTAssertEqual(present.evidence.badgeEscalation?.failedAttempts, 0)
        XCTAssertEqual(present.evidence.badgeEscalation?.issueCount, 0)
        XCTAssertEqual(present.evidence.badgeEscalation?.requiredAction, "none")
        XCTAssertEqual(present.evidence.badgeEscalation?.lastPresentAt, reset.observedAt)

        let (retry, absent) = try await evaluate(failures(5) + [reset,
            signal("after", "absent", "2026-07-13T14:59:21.000Z")])
        XCTAssertEqual(retry.reasonCodes, ["BADGE_NOT_PRESENT"])
        XCTAssertEqual(absent.evidence.badgeEscalation?.failedAttempts, 1)
    }

    func testPresentLaterWithinTheSameMillisecondResets() async throws {
        let taps = (0..<5).map { signal("same_ms_\($0)", "absent", "2026-07-13T14:59:58.123Z") }
        let (allowed, _) = try await evaluate(taps + [signal("same_ms_reset", "present", "2026-07-13T14:59:58.1234Z")])
        XCTAssertEqual(allowed.outcome, .allow)
    }

    func testConflictingPresentCannotResetAndInputOrderDoesNotMatter() async throws {
        let conflict = [signal("yes", "present", "2026-07-13T14:59:20.000Z"),
                        signal("no", "unknown", "2026-07-13T14:59:20.000Z")]
        let input = failures(4) + conflict
        let (first, evidence) = try await evaluate(input)
        let (second, reversed) = try await evaluate(input.reversed())
        XCTAssertEqual(first.reasonCodes, ["BADGE_ISSUES_REAUTH"])
        XCTAssertEqual(second.reasonCodes, first.reasonCodes)
        XCTAssertEqual(evidence.evidence.badgeEscalation?.failedAttempts, 5)
        XCTAssertEqual(evidence.evidence.badgeEscalation, reversed.evidence.badgeEscalation)
        XCTAssertNil(evidence.evidence.badgeEscalation?.lastPresentAt)
    }

    func testClockWindowScopeAndFuturePresentDoNotEraseFailures() async throws {
        let input = failures(2) + [
            signal("boundary", "removed", "2026-07-13T14:45:00.000Z"),
            signal("old", "forced", "2026-07-13T14:44:59.999Z"),
            signal("other-device", "absent", now, deviceId: "dev_other"),
            signal("other-source", "absent", now, connectorId: "conn_northwind_ms")
        ]
        let (result, evidence) = try await evaluate(input)
        XCTAssertEqual(result.reasonCodes, ["BADGE_RETRY_EXHAUSTED_MFA"])
        XCTAssertEqual(evidence.evidence.badgeEscalation?.failedAttempts, 4)
        XCTAssertNil(evidence.evidence.badgeEscalation?.lastPresentAt)
        for timestamp in ["2026-07-13T15:00:00.001Z", "invalid"] {
            let (uncertain, snapshot) = try await evaluate(input + [signal("uncertain", "present", timestamp)])
            XCTAssertEqual(uncertain.reasonCodes, ["BADGE_ISSUES_REAUTH"])
            XCTAssertEqual(uncertain.outcome, .restrict)
            XCTAssertEqual(snapshot.evidence.badgeBinding, "absent")
            XCTAssertEqual(snapshot.evidence.badgeEscalation?.historyUncertain, true)
            XCTAssertNil(snapshot.evidence.badgeEscalation?.lastPresentAt)
        }
    }

    func testReevaluationAndRequestContextCannotManufactureAttemptsOrReset() async throws {
        let api = MockSignalGridAPI(fixtureBadgeSignals: failures(3), fixtureNow: now)
        let request = EvaluateRequest(identityRef: "nurse.compliant", deviceRef: device,
                                      workflowKey: "clinical-session", requestContext: ["failedAttempts": "0"])
        let first = try await api.evaluate(request)
        let second = try await api.evaluate(request)
        let firstEvidence = try await api.fetchEvidence(decisionId: first.decisionId).snapshot
        let secondEvidence = try await api.fetchEvidence(decisionId: second.decisionId).snapshot
        XCTAssertEqual(first.reasonCodes, ["BADGE_RETRY_EXHAUSTED_MFA"])
        XCTAssertEqual(second.reasonCodes, first.reasonCodes)
        XCTAssertEqual(firstEvidence.evidence.badgeEscalation, secondEvidence.evidence.badgeEscalation)
    }

    func testDenyPrecedenceAndTenantsWithoutBadgeFeedRemainV1() async throws {
        let (denied, _) = try await evaluate(failures(6), identity: "nurse.disabled")
        XCTAssertEqual(denied.outcome, .deny)
        let api = MockSignalGridAPI(fixtureBadgeSignals: failures(6), fixtureNow: now, badgeFeedEnabled: false)
        let result = try await api.evaluate(EvaluateRequest(identityRef: "nurse.badge_missing", deviceRef: device,
                                                           workflowKey: "clinical-session"))
        XCTAssertEqual(result.outcome, .allow)
        XCTAssertEqual(result.policyVersion, 1)
        let evidence = try await api.fetchEvidence(decisionId: result.decisionId).snapshot
        XCTAssertNil(evidence.evidence.badgeEscalation)
    }

    func testReingestionAndEquivalentTimestampsAreNotNewAttempts() async throws {
        let original = signal("source", "absent", "2026-07-13T14:59:20Z")
        let duplicate = NormalizedSignal(id: "second-ingestion", tenantId: original.tenantId,
            connectorId: original.connectorId, subjectType: original.subjectType, subjectId: original.subjectId,
            category: original.category, value: original.value, observedAt: "2026-07-13T14:59:20.000Z",
            freshness: original.freshness, sourceReference: original.sourceReference)
        let (result, snapshot) = try await evaluate(failures(1) + [original, duplicate])
        XCTAssertEqual(result.reasonCodes, ["BADGE_NOT_PRESENT"])
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.failedAttempts, 2)
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.issueCount, 2)
    }

    func testUncertainHistoryPreservesForcedRemovalDeny() async throws {
        let (result, snapshot) = try await evaluate([
            signal("forced", "forced", "2026-07-13T14:59:20Z"),
            signal("future", "present", "2026-07-13T15:00:01Z")
        ])
        XCTAssertEqual(result.reasonCodes, ["BADGE_FORCED_REMOVAL"])
        XCTAssertEqual(result.outcome, .deny)
        XCTAssertEqual(snapshot.evidence.badgeBinding, "forced")
    }

    func testStalePresentCannotResetOrVouchOverFreshFailures() async throws {
        let stale = NormalizedSignal(id: "stale-present", tenantId: DemoFixtures.tenant.id,
            connectorId: "conn_northwind_dockbridge", subjectType: "device", subjectId: "dev_ipad_ward_01",
            category: "badge_binding", value: .string("present"), observedAt: "2026-07-13T14:59:20Z",
            freshness: .stale, sourceReference: "fixture:stale-badge")
        let (result, snapshot) = try await evaluate(failures(5) + [stale])
        XCTAssertEqual(result.reasonCodes, ["BADGE_ISSUES_REAUTH"])
        XCTAssertEqual(result.outcome, .restrict)
        XCTAssertEqual(snapshot.evidence.badgeBinding, "absent")
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.failedAttempts, 5)
        XCTAssertNil(snapshot.evidence.badgeEscalation?.lastPresentAt)
    }

    func testFeedSelectsPolicyButAllStoredDeviceBadgeSourcesCount() async throws {
        let (result, snapshot) = try await evaluate(failures(4) + [
            signal("other-source", "absent", now, connectorId: "conn_northwind_ms")
        ])
        XCTAssertEqual(result.reasonCodes, ["BADGE_ISSUES_REAUTH"])
        XCTAssertEqual(result.outcome, .restrict)
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.failedAttempts, 5)
    }

    func testImpossibleCalendarOrClockReadCannotEstablishPresence() async throws {
        for timestamp in ["2026-02-30T15:00:00Z", "2026-07-12T24:00:00Z", "2026-07-13T15:00:00"] {
            let (result, snapshot) = try await evaluate([signal("bad-date", "present", timestamp)])
            XCTAssertEqual(result.reasonCodes, ["BADGE_ISSUES_REAUTH"], timestamp)
            XCTAssertEqual(result.outcome, .restrict, timestamp)
            XCTAssertEqual(snapshot.evidence.badgeEscalation?.historyUncertain, true, timestamp)
        }
    }

    func testFreshAndStalePresentConflictCannotResetInEitherOrder() async throws {
        let fresh = signal("fresh-present", "present", "2026-07-13T14:59:20Z")
        for sameSource in [false, true] {
            let stale = NormalizedSignal(id: "stale-present", tenantId: fresh.tenantId,
                connectorId: fresh.connectorId, subjectType: fresh.subjectType, subjectId: fresh.subjectId,
                category: fresh.category, value: fresh.value, observedAt: "2026-07-13T14:59:20.000Z",
                freshness: .stale, sourceReference: sameSource ? fresh.sourceReference : "fixture:other-badge-source")
            for readings in [[fresh, stale], [stale, fresh]] {
                let (result, snapshot) = try await evaluate(failures(5) + readings)
                XCTAssertEqual(result.reasonCodes, ["BADGE_ISSUES_REAUTH"])
                XCTAssertEqual(result.outcome, .restrict)
                XCTAssertEqual(snapshot.evidence.badgeEscalation?.failedAttempts, 5)
                XCTAssertNil(snapshot.evidence.badgeEscalation?.lastPresentAt)
            }
        }
    }

    func testKnownRemovalRetainsItsReasonDespiteUncertainRepeatedHistory() async throws {
        let (result, snapshot) = try await evaluate(failures(5) + [
            signal("removed", "removed", "2026-07-13T14:59:20Z"),
            signal("future-present", "present", "2026-07-13T15:00:01Z")
        ])
        XCTAssertEqual(result.reasonCodes, ["BADGE_REMOVED"])
        XCTAssertEqual(result.outcome, .restrict)
        XCTAssertEqual(snapshot.evidence.badgeBinding, "removed")
    }

    func testProlepticGregorianInvalidLeapDayCannotBeClearedByPresentRead() async throws {
        let (result, snapshot) = try await evaluate([
            signal("invalid-old", "present", "1500-02-29T15:00:00Z"),
            signal("present-now", "present", now)
        ])
        XCTAssertEqual(result.reasonCodes, ["BADGE_ISSUES_REAUTH"])
        XCTAssertEqual(result.outcome, .restrict)
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.historyUncertain, true)
    }

    func testProlepticGregorianReformDateKeepsItsStatedInstant() async throws {
        let (_, snapshot) = try await evaluate([signal("reform-date", "present", "1582-10-10T15:00:00Z")])
        XCTAssertEqual(snapshot.evidence.badgeEscalation?.lastPresentAt, "1582-10-10T15:00:00.000Z")
        XCTAssertNil(snapshot.evidence.badgeEscalation?.historyUncertain)
    }

    func testHistoricalFixtureRulesAndDigestsRemainPinned() {
        let versions = DemoFixtures.policyVersions
        XCTAssertEqual(versions.first { $0.version == 1 }?.digest, "sha256:demo-policy-v1")
        XCTAssertEqual(versions.first { $0.version == 2 }?.digest, "sha256:demo-policy-v2-draft")
        XCTAssertEqual(versions.first { $0.version == 3 }?.digest, "sha256:demo-policy-v3")
        XCTAssertEqual(versions.first { $0.version == 3 }?.rules.last?.reasonCode, "BADGE_NOT_PRESENT")
        XCTAssertFalse(versions.filter { $0.version < 6 }.flatMap(\.rules).contains { ["BADGE_RETRY_EXHAUSTED_MFA", "BADGE_ISSUES_REAUTH"].contains($0.reasonCode) })
    }
}
