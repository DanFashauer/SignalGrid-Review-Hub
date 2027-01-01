// Real web pages. On an iPhone simulator WebKit can hold a page back for minutes when no app is
// running, so Xcode runs these inside the app (EnterpriseShellPageTests in ../project.yml).
// SwiftPM runs the same tests on macOS, where a page needs no app.
#if canImport(WebKit)
import XCTest
import WebKit
#if canImport(UIKit)
import UIKit
#endif
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#else
@testable import EnterpriseShell
#endif

/// A page, on the running app's screen when there is one. No wait is without an end: a page that
/// stands still fails its test and does not hold up the whole run.
@MainActor
final class ShownPage: NSObject, WKNavigationDelegate {
    struct StoodStill: Error { let what: String }

    let view: WKWebView
    private let loaded = XCTestExpectation(description: "page loaded")
    private var answer: Result<Any, Error>?

    init(_ configuration: WKWebViewConfiguration) {
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: configuration)
        super.init()
        view.navigationDelegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded.fulfill() }

    func open(_ html: String) async throws {
        #if canImport(UIKit)
        try window().addSubview(view)
        #endif
        view.loadHTMLString(html, baseURL: URL(string: "https://app.example.com/"))
        guard await XCTWaiter().fulfillment(of: [loaded], timeout: 60) == .completed else {
            throw StoodStill(what: "the page did not load")
        }
    }

    func run(_ script: String, in world: WKContentWorld) async throws -> Any? {
        let answered = XCTestExpectation(description: "script answered")
        answer = nil
        view.callAsyncJavaScript(script, arguments: [:], in: nil, in: world) { [weak self] in
            self?.answer = $0
            answered.fulfill()
        }
        guard await XCTWaiter().fulfillment(of: [answered], timeout: 120) == .completed, let answer else {
            throw StoodStill(what: "the script did not answer")
        }
        return try answer.get()
    }

    func close() { view.removeFromSuperview() }

    #if canImport(UIKit)
    private func window() throws -> UIWindow {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let window = scenes.flatMap({ $0.windows }).first(where: { !$0.isHidden }) else {
            throw StoodStill(what: "the app shows no window")
        }
        return window
    }
    #endif
}

final class WebPageTests: XCTestCase {
    /// Every place a page can take the interfaces from. Each answers with the ones it found there.
    private static let lookEverywhere = """
    const names = ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"];
    const found = (w) => names.filter((n) => typeof w[n] !== "undefined").join(" ") || "none";
    const late = (p) => Promise.race([p, new Promise((done) => setTimeout(done, 15000, "no answer"))]);
    const frame = (set) => late(new Promise((done) => {
      const f = document.createElement("iframe");
      if (set) { f.onload = () => done(found(f.contentWindow)); set(f); }
      document.body.append(f);
      if (!set) done(found(f.contentWindow)); // read at once, before anything loads
    }));
    const link = (text, type) => URL.createObjectURL(new Blob([text], { type }));
    const seen = {};
    seen.page = found(window);
    seen.newFrameAtOnce = await frame(null);
    seen.srcdoc = await frame((f) => { f.srcdoc = "<p>x</p>"; });
    seen.aboutBlank = await frame((f) => { f.src = "about:blank"; });
    seen.blob = await frame((f) => { f.src = link("<p>x</p>", "text/html"); });
    seen.worker = await late(new Promise((done) => {
      const w = new Worker(link(`postMessage(${JSON.stringify(names)}.filter((n) => typeof self[n] !== "undefined").join(" ") || "none")`, "text/javascript"));
      w.onmessage = (e) => done(e.data);
      w.onerror = () => done("worker failed");
    }));
    return seen;
    """

    @MainActor
    private func look(with configuration: WKWebViewConfiguration) async throws -> [String: String] {
        let page = ShownPage(configuration)
        defer { page.close() }
        // The app asks the web view, which hands back a copy of what it was given.
        XCTAssertEqual(ManagedAppContainment.isLockedDown(page.view.configuration), ManagedAppContainment.isLockedDown(configuration))
        try await page.open("<!doctype html><body></body>")
        let seen = try await page.run(Self.lookEverywhere, in: .page)
        return try XCTUnwrap(seen as? [String: String])
    }

    @MainActor
    func testAPageFindsNoPeerConnectionAnywhere() async throws {
        let configuration = ManagedAppContainment.configuration()
        XCTAssertTrue(ManagedAppContainment.isLockedDown(configuration))
        let seen = try await look(with: configuration)
        XCTAssertEqual(seen.count, 6)
        for (place, found) in seen { XCTAssertEqual(found, "none", place) }

        // The same look without the mode finds them, so the test above can fail.
        let open = WKWebViewConfiguration()
        XCTAssertFalse(ManagedAppContainment.isLockedDown(open))
        let usual = try await look(with: open)
        XCTAssertTrue(usual["page"]?.contains("RTCPeerConnection") == true, "\(usual)")
        XCTAssertTrue(usual["newFrameAtOnce"]?.contains("RTCPeerConnection") == true, "\(usual)")
    }
}
#endif
