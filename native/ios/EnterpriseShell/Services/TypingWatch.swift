import UIKit
import WebKit

/// Says when somebody types. The on-screen keyboard belongs to the system, so its touches never
/// reach `SessionWindow`, and a person who only types would lose the session while working.
///
/// Only a person's typing counts. iOS posts the two notifications for an edit by hand, not when
/// code sets the text. In a web page the watcher lives in a world of its own: the page can
/// neither see nor call it, and a key press made by a script is not `isTrusted`.
final class TypingWatch: NSObject, WKScriptMessageHandler {
    private static let name = "typing"
    private static let world = WKContentWorld.world(name: "SignalGridTyping")
    /// Only `keydown`: an `input` event is trusted even when a script caused it.
    private static let script = """
    window.addEventListener("keydown", (e) => {
      if (e.isTrusted) window.webkit.messageHandlers.\(name).postMessage(null);
    }, true);
    """

    private let onKey: () -> Void

    init(onKey: @escaping () -> Void) {
        self.onKey = onKey
    }

    /// The app's own text fields.
    func watchFields() {
        for name in [UITextField.textDidChangeNotification, UITextView.textDidChangeNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(typed), name: name, object: nil)
        }
    }

    /// The pages of one web view. Call before it loads.
    func watchPages(of controller: WKUserContentController) {
        controller.add(self, contentWorld: Self.world, name: Self.name)
        controller.addUserScript(WKUserScript(
            source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: Self.world))
    }

    @objc private func typed() {
        onKey()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        onKey()
    }
}
