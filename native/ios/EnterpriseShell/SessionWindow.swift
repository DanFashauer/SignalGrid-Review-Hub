import UIKit

/// A window that reports genuine user interaction to SessionStateManager so the
/// active-session idle timeout resets on a touch or a key. Because it observes at the window
/// level, taps on any control (buttons, scrolling, etc.) count as activity — which
/// is what an inactivity timeout should measure.
final class SessionWindow: UIWindow {
    override func sendEvent(_ event: UIEvent) {
        let touched = event.type == .touches
            && event.allTouches?.contains(where: { $0.phase == .began || $0.phase == .ended }) == true
        // A key on a connected keyboard. The on-screen keyboard is TypingWatch's part.
        let pressed = (event as? UIPressesEvent)?.allPresses.contains(where: { $0.phase == .began }) == true
        if touched || pressed {
            // The time limit had passed: this touch or key belongs to nobody's session.
            guard SessionStateManager.shared.userDidInteract() else { return }
        }
        super.sendEvent(event)
    }
}
