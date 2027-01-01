// SwiftPM scans this directory for the logic suite; these need the app around them
// and run in EnterpriseShellPageTests.
#if canImport(UIKit) && !SWIFT_PACKAGE
import XCTest
import UIKit
import WebKit
@testable import EnterpriseShell

final class SessionScreenTests: XCTestCase {
    @MainActor
    func testTheCoverStaysUntilTheLimitWasAsked() {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let cover = PrivacyCover(window)
        XCTAssertTrue(window.isHidden)
        XCTAssertGreaterThan(window.windowLevel.rawValue, UIWindow.Level.alert.rawValue)

        cover.show()
        XCTAssertFalse(window.isHidden)
        var coveredDuringTheCheck = false
        cover.takeOff { coveredDuringTheCheck = !window.isHidden }
        XCTAssertTrue(coveredDuringTheCheck)
        XCTAssertTrue(window.isHidden)
    }

    func testTypingInAFieldCounts() {
        var keys = 0
        let watch = TypingWatch { keys += 1 }
        watch.watchFields()
        NotificationCenter.default.post(name: UITextField.textDidChangeNotification, object: UITextField())
        NotificationCenter.default.post(name: UITextView.textDidChangeNotification, object: UITextView())
        XCTAssertEqual(keys, 2)
        withExtendedLifetime(watch) {}
    }

    /// A page must not be able to keep a session open by itself.
    @MainActor
    func testAPageCannotPretendThatSomebodyTypes() async throws {
        var keys = 0
        let watch = TypingWatch { keys += 1 }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        watch.watchPages(of: configuration.userContentController)
        let page = ShownPage(configuration)
        defer { page.close() }
        try await page.open("<!doctype html><body><input id=i></body>")

        let seen = try await page.run("""
        const i = document.getElementById("i");
        i.focus();
        i.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        document.execCommand("insertText", false, "a");
        return typeof window.webkit?.messageHandlers?.typing;
        """, in: .page)
        XCTAssertEqual(seen as? String, "undefined")
        // A message sent by the page would have arrived before this second answer.
        _ = try await page.run("return 1", in: .page)
        XCTAssertEqual(keys, 0)

        // The watcher itself works: a message from its own world arrives.
        _ = try await page.run("window.webkit.messageHandlers.typing.postMessage(null)", in: .world(name: "SignalGridTyping"))
        _ = try await page.run("return 1", in: .page)
        XCTAssertEqual(keys, 1)
    }
}
#endif
