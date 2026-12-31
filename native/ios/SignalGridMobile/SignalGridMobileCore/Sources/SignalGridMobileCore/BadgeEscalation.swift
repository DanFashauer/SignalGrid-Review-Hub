import Foundation

public struct BadgeEscalationSettings: Codable, Hashable, Sendable {
    public let badgeRetryLimit: Int
    public let badgeIssueLimit: Int
    /// Milliseconds, matching the versioned TypeScript policy specification.
    public let badgeIssueWindow: Int
}

public struct BadgeEscalationEvidence: Codable, Hashable, Sendable {
    public let failedAttempts: Int
    public let issueCount: Int
    public let windowStartedAt: String
    public let evaluatedAt: String
    public let lastPresentAt: String?
    public let settings: BadgeEscalationSettings
    public let historyUncertain: Bool?
    public let requiredAction: String
    public let rung: String
}

/// The mock's deterministic fixture counterpart to the core evidence builder.
/// No native badge reader or authentication provider runs here. Histories are
/// immutable stored observations; evaluating again does not mint another attempt.
struct FixtureBadgeEvidence {
    let binding: String
    let signals: [NormalizedSignal]
    let escalation: BadgeEscalationEvidence

    static func derive(signals: [NormalizedSignal], tenantId: String, deviceId: String,
                       now: String,
                       settings: BadgeEscalationSettings) -> FixtureBadgeEvidence {
        // Foundation normalizes impossible dates (February 30, 24:00). The
        // core instead rejects them, and accepts only explicit zoned instants.
        let stampPattern = try? NSRegularExpression(pattern:
            #"^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(?:([Zz])|([+-])(\d{2})(?::?(\d{2}))?)$"#)
        func observedDate(_ stamp: String) -> Date? {
            guard let match = stampPattern?.firstMatch(in: stamp, range: NSRange(stamp.startIndex..., in: stamp)) else { return nil }
            func capture(_ index: Int) -> String? {
                Range(match.range(at: index), in: stamp).map { String(stamp[$0]) }
            }
            func number(_ index: Int) -> Int { capture(index).flatMap(Int.init) ?? 0 }
            let year = number(1), month = number(2), day = number(3)
            let hour = number(4), minute = number(5), second = number(6)
            let offsetHour = number(10), offsetMinute = number(11)
            guard year >= 100, (1...12).contains(month), hour <= 23, minute <= 59, second <= 59,
                  offsetHour <= 23, offsetMinute <= 59 else { return nil }
            let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
            let monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
            guard (1...monthDays[month - 1]).contains(day) else { return nil }
            // Explicit proleptic Gregorian days-from-civil, matching Date.UTC.
            // Foundation's Gregorian calendar instead switches to Julian dates
            // before the 1582 reform, admitting 1500-02-29 and shifting old dates.
            let y = year - (month <= 2 ? 1 : 0)
            let era = y / 400
            let yoe = y - era * 400
            let mp = month + (month > 2 ? -3 : 9)
            let doy = (153 * mp + 2) / 5 + day - 1
            let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
            let days = era * 146_097 + doe - 719_468
            let offset = (offsetHour * 60 + offsetMinute) * 60 * (capture(9) == "-" ? -1 : 1)
            let fraction = Double("0" + (capture(7) ?? "")) ?? 0  // finer digits still order two taps
            let seconds = Double(days) * 86_400 + Double(hour * 3600 + minute * 60 + second - offset) + fraction
            return Date(timeIntervalSince1970: seconds)
        }
        func isoStamp(_ date: Date) -> String {
            // ISO8601DateFormatter has the same hybrid-calendar issue on output.
            // Invert days-from-civil directly, keeping UTC and millisecond shape.
            let milliseconds = Int((date.timeIntervalSince1970 * 1000).rounded())
            let day = Int(floor(Double(milliseconds) / 86_400_000))
            let inDay = milliseconds - day * 86_400_000
            let z = day + 719_468
            let era = (z >= 0 ? z : z - 146_096) / 146_097
            let doe = z - era * 146_097
            let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
            let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
            let mp = (5 * doy + 2) / 153
            let d = doy - (153 * mp + 2) / 5 + 1
            let month = mp + (mp < 10 ? 3 : -9)
            let year = yoe + era * 400 + (month <= 2 ? 1 : 0)
            return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", year, month, d,
                          inDay / 3_600_000, inDay / 60_000 % 60, inDay / 1000 % 60, inDay % 1000)
        }
        // The fixture clock is fixed, and its malformed form fails closed below.
        let evaluated = observedDate(now)
        let windowStart = evaluated?.addingTimeInterval(-Double(settings.badgeIssueWindow) / 1000)
        let scoped = signals.filter {
            $0.tenantId == tenantId && $0.subjectType == "device" && $0.subjectId == deviceId &&
                $0.category == "badge_binding"
        }
        // Re-ingesting the same source observation is not a new failed tap.
        func freshnessSeverity(_ freshness: Freshness) -> Int {
            switch freshness {
            case .fresh: return 0
            case .missing: return 1
            case .unknown: return 2
            case .stale: return 3
            case .expired: return 4
            }
        }
        var unique: [FixtureBadgeObservationKey: NormalizedSignal] = [:]
        for signal in scoped {
            let instant = observedDate(signal.observedAt)
            let key = FixtureBadgeObservationKey(connectorId: signal.connectorId,
                instant: instant, unparsedStamp: instant == nil ? signal.observedAt : nil,
                sourceReference: signal.sourceReference, value: signal.value)
            if let existing = unique[key], freshnessSeverity(existing.freshness) >= freshnessSeverity(signal.freshness) { continue }
            unique[key] = signal
        }
        let observations = Array(unique.values)
        let malformed = evaluated == nil || observations.contains {
            guard let date = observedDate($0.observedAt), let evaluated else { return true }
            return date > evaluated
        }
        let eligible = observations.compactMap { signal -> (NormalizedSignal, Date)? in
            guard let date = observedDate(signal.observedAt), let evaluated, date <= evaluated else { return nil }
            return (signal, date)
        }
        func binding(_ signal: NormalizedSignal) -> String {
            if case .string(let value) = signal.value { return value }
            return "unknown"
        }
        let groups = Dictionary(grouping: eligible, by: { $0.1 })
        // Only a fresh successful read can reset. A timestamp conflict cannot.
        let lastPresent = groups.filter {
            $0.value.allSatisfy { binding($0.0) == "present" && $0.0.freshness == .fresh }
        }.keys.max()
        // Match the core's fresh-first, worst-wins current badge fold. A newer
        // stale good reading cannot erase an older fresh accusation. Illegible
        // accusations still stand; an illegible good reading cannot vouch.
        let orderable = eligible
        let freshAt = orderable.filter { $0.0.freshness == .fresh }.map { $0.1 }.max()
        let selectedAt = freshAt ?? orderable.map { $0.1 }.max()
        let selected = orderable.filter {
            $0.1 == selectedAt || (freshAt != nil && $0.0.freshness != .fresh && $0.1 >= freshAt!)
        }.map { $0.0 }
        func severity(_ value: String) -> Int {
            switch value {
            case "present": return 0
            case "absent": return 2
            case "removed": return 3
            case "forced": return 4
            default: return 1
            }
        }
        func readable(_ signal: NormalizedSignal) -> String {
            let value = binding(signal)
            return ["present", "absent", "removed", "forced"].contains(value) ? value : "unreadable"
        }
        var current = selected.map(readable).max { severity($0) < severity($1) } ??
            (observations.isEmpty ? "unknown" : "unreadable")
        for signal in observations {
            let date = observedDate(signal.observedAt)
            guard date == nil || evaluated == nil || date! > evaluated! else { continue }
            let value = readable(signal)
            if severity(value) > severity(current) { current = value }
        }
        // The mock has no separate dock-freshness gate: never let its stale
        // positive fixture imply trust the real core would withhold there.
        if current == "present" && (freshAt == nil || selected.contains { $0.freshness != .fresh }) { current = "unreadable" }
        if malformed && current == "present" { current = "unreadable" }
        let failures = eligible.filter {
            binding($0.0) != "present" && $0.1 >= (windowStart ?? .distantFuture) &&
                (lastPresent == nil || $0.1 > lastPresent!)
        }.count
        let rung: String
        let action: String
        if malformed { rung = "reauth"; action = "credentials" }
        else if current == "present" { rung = "none"; action = "none" }
        else if failures >= settings.badgeIssueLimit { rung = "reauth"; action = "credentials" }
        else if failures >= settings.badgeRetryLimit { rung = "mfa"; action = "mfa" }
        else { rung = "retry"; action = "tap_badge" }
        return FixtureBadgeEvidence(binding: current, signals: scoped, escalation: BadgeEscalationEvidence(
            failedAttempts: failures, issueCount: failures,
            windowStartedAt: windowStart.map(isoStamp) ?? now, evaluatedAt: now,
            lastPresentAt: lastPresent.map(isoStamp), settings: settings,
            historyUncertain: malformed ? true : nil, requiredAction: action, rung: rung))
    }
}

private struct FixtureBadgeObservationKey: Hashable {
    let connectorId: String
    let instant: Date?
    let unparsedStamp: String?
    let sourceReference: String
    let value: JSONValue
}
