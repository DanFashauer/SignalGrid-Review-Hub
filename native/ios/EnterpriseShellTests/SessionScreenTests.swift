// SwiftPM scans this directory for the logic suite; these need UIKit and run in the Xcode bundle.
#if canImport(UIKit) && !SWIFT_PACKAGE
import XCTest
import UIKit
import WebKit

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

    private final class Loaded: NSObject, WKNavigationDelegate {
        let done = XCTestExpectation(description: "page loaded")
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { done.fulfill() }
    }

    /// A page must not be able to keep a session open by itself.
    @MainActor
    func testAPageCannotPretendThatSomebodyTypes() async throws {
        var keys = 0
        let watch = TypingWatch { keys += 1 }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        watch.watchPages(of: configuration.userContentController)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: configuration)
        let loaded = Loaded()
        view.navigationDelegate = loaded
        view.loadHTMLString("<!doctype html><body><input id=i></body>", baseURL: URL(string: "https://app.example.com/"))
        await fulfillment(of: [loaded.done], timeout: 60)

        let seen = try await view.callAsyncJavaScript("""
        const i = document.getElementById("i");
        i.focus();
        i.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        document.execCommand("insertText", false, "a");
        return typeof window.webkit?.messageHandlers?.typing;
        """, arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(seen as? String, "undefined")
        // A message sent by the page would have arrived before this second answer.
        _ = try await view.callAsyncJavaScript("return 1", arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(keys, 0)

        // The watcher itself works: a message from its own world arrives.
        _ = try await view.callAsyncJavaScript("window.webkit.messageHandlers.typing.postMessage(null)",
                                               arguments: [:], in: nil,
                                               contentWorld: .world(name: "SignalGridTyping"))
        _ = try await view.callAsyncJavaScript("return 1", arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(keys, 1)
    }
}
#endif
