import Foundation

/// What iOS answered when the app asked to lock itself into Autonomous Single App
/// Mode. `KioskController` keeps the current answer; it is a type of its own, without
/// UIKit, so that what follows from an answer can be tested.
enum AsamProbe: String {
    /// No completed request yet (or the org opted out, so none was made).
    /// Proves nothing either way — and is therefore REFUSED as evidence.
    case notAttempted
    /// The OS refused ASAM: unsupervised or not permitted. The only answer that
    /// a code-free local sign-in may rely on.
    case unavailable
    /// ASAM (or manual Guided Access) was granted at least once this process:
    /// the device IS supervised. Sticky — a later release never downgrades it.
    case engaged

    /// iOS also answers no to a release on a phone that was never locked. True only
    /// then: it refused the lock itself, and nothing holds the phone now. Every other
    /// refused release leaves the holder locked in, and they must be told.
    ///
    /// A phone that a management server holds in Single App Mode, without this app
    /// being permitted, also refuses the lock. There Guided Access should read as on,
    /// so `kioskActive` is true and the warning stays. Not tested on a managed device.
    func hadNothingToRelease(kioskActive: Bool) -> Bool {
        self == .unavailable && !kioskActive
    }
}
