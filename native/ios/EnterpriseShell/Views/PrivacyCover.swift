import UIKit

/// A plain cover over everything the app shows, alerts and host pages too, from the moment the
/// app leaves the front. iOS takes its picture for the app switcher, and for the first moment of
/// a return, from what is on screen then. It comes off only after the time limit was asked.
@MainActor
final class PrivacyCover {
    private let window: UIWindow

    init(_ window: UIWindow) {
        self.window = window
        let page = UIViewController()
        page.view.backgroundColor = .systemBackground
        window.rootViewController = page
        window.windowLevel = UIWindow.Level(rawValue: .greatestFiniteMagnitude)
        window.isHidden = true
    }

    /// Never the key window: the field being typed in keeps its place.
    func show() {
        window.isHidden = false
    }

    /// `check` runs while the cover still lies over the old screen.
    func takeOff(after check: () -> Void) {
        check()
        window.isHidden = true
    }
}
