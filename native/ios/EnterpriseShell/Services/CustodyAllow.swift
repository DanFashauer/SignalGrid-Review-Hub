import Foundation

/// Custody-allow (DR-066): the third guard AROUND the engine, and the Swift twin of
/// `lib/signalgrid-simulator/src/custody-allow.ts`. Both replay
/// `native/shared/custody-allow-vectors.json`.
///
/// `DecisionEngine.swift` is a byte-faithful port (golden rule 1) and is not edited.
/// It has no removal rule of its own yet, so on this path the guard is also what stops
/// an undock with no session at all.
///
/// THE RULE: every `dock.device_undocked` must be claimed by another signal that says
/// `active` is true and names the same `deviceRef`. If one is not, the decision becomes
/// what the engine gives an unclaimed undock: no allow, CUSTODY_EXCEPTION, and its three
/// outcomes. A `deviceRef` counts only when it is made of visible ASCII characters, so both
/// twins read it alike, and names are compared byte by byte: Swift calls a Kelvin sign
/// equal to the letter K. Nothing the engine returned is weakened. No clock, no randomness.
enum CustodyAllow {

    private static let stricterThanCustody = ["deny", "restrict", "step_up"]
    private static let custodyOutcomes = ["alert_operator", "create_ticket", "route_to_owner"]
    /// The engine reports these only together with the allow this guard takes away.
    private static let trustReasons = ["APPLE_DECLARED_STATE_TRUSTED", "IDENTITY_AND_POSTURE_TRUSTED"]

    static func hasUnclaimedRemoval(_ signals: [DecisionEngine.Signal]) -> Bool {
        func isUndock(_ signal: DecisionEngine.Signal) -> Bool { signal.type == "dock.device_undocked" }
        return signals.filter(isUndock).contains { undock in
            guard let device = undock.attributes["deviceRef"].map({ Array($0.utf8) }),
                  !device.isEmpty, device.allSatisfy({ (0x21...0x7E).contains($0) }) else { return true }
            // An undock cannot vouch for itself or for another undock.
            return !signals.contains {
                !isUndock($0) && $0.attributes["active"] == "true"
                    && $0.attributes["deviceRef"].map({ Array($0.utf8) }) == device
            }
        }
    }

    static func guardCustody(_ signals: [DecisionEngine.Signal],
                             _ decision: DecisionEngine.Result) -> DecisionEngine.Result {
        guard hasUnclaimedRemoval(signals) else { return decision }

        let kept = decision.allOutcomes.filter { $0 != "allow" && !custodyOutcomes.contains($0) }
        let stricter = kept.filter { stricterThanCustody.contains($0) }
        let outcomes = stricter + custodyOutcomes + kept.filter { !stricterThanCustody.contains($0) }

        var reasonCodes = decision.reasonCodes.filter { !trustReasons.contains($0) }
        let allowRestedOnTrust = reasonCodes.count < decision.reasonCodes.count
        if !reasonCodes.contains("CUSTODY_EXCEPTION") { reasonCodes.append("CUSTODY_EXCEPTION") }
        if decision.allOutcomes.contains("allow") && !allowRestedOnTrust {
            reasonCodes.append("ALLOW_REMOVED_DUE_TO_CUSTODY_FAILURE")
        }

        return DecisionEngine.Result(
            // The engine's own answer when no allow is left: hold for a step-up.
            outcome: decision.outcome == .allow ? .step_up : decision.outcome,
            reasonCodes: reasonCodes,
            explanation: stricter.isEmpty
                ? "Operational exception routed: \(reasonCodes.joined(separator: ", "))."
                : decision.explanation,
            allOutcomes: outcomes
        )
    }
}
