import Foundation

/// How long nobody has touched the phone, and whether that is too long.
///
/// A `Timer` alone cannot answer this: it stands still while the phone sleeps, so a phone
/// that slept for an hour would wake in the last person's session. This remembers the last
/// touch on a clock that goes on during sleep and that nobody can set back, and is asked
/// again whenever the app comes to the front, at every touch and when the timer fires.
///
/// Every unknown ends the session: no remembered touch, no clock, a clock that went
/// backwards, or a limit that is no positive number.
struct IdleLimit {
    /// Used until the person's own limit is known, which is only after the sign-in.
    static let standard: TimeInterval = 300

    private var lastTouch: TimeInterval?
    private var limit: TimeInterval = 0

    /// A badge was tapped: its person is there now.
    mutating func start(limit: TimeInterval, now: TimeInterval?) {
        self.limit = limit
        lastTouch = now
    }

    /// The sign-in is done and the session may open, with the limit of its person. False means
    /// too much time has passed since the badge tap: whoever holds the phone now may be another.
    mutating func signedIn(limit: TimeInterval, now: TimeInterval?) -> Bool {
        self.limit = limit
        return touch(now: now)
    }

    /// No session, nothing remembered.
    mutating func stop() {
        self = IdleLimit()
    }

    /// Someone touched the screen or typed. Counts only within the limit: the first touch after it is
    /// the next person's, and must not bring the session back. False means the session is over.
    mutating func touch(now: TimeInterval?) -> Bool {
        guard remaining(now: now) > 0 else { return false }
        lastTouch = now
        return true
    }

    /// Seconds left before the session ends; 0 when it is over.
    func remaining(now: TimeInterval?) -> TimeInterval {
        guard let lastTouch, let now, lastTouch.isFinite, now.isFinite, now >= lastTouch,
              limit.isFinite, limit > 0 else { return 0 }
        return max(0, limit - (now - lastTouch))
    }

    /// Seconds on the system's continuous clock. Not the date: that can be set back.
    static func now() -> TimeInterval? {
        #if canImport(Darwin)
        // Goes on while the device sleeps, unlike CLOCK_UPTIME_RAW. 0 means it failed.
        let nanoseconds = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
        return nanoseconds == 0 ? nil : TimeInterval(nanoseconds) / 1_000_000_000
        #else
        return nil
        #endif
    }
}
