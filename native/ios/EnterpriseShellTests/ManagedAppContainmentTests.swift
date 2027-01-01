import XCTest
#if canImport(WebKit)
import WebKit
#endif

// In Xcode ManagedAppContainment is compiled directly into this test bundle (see
// `EnterpriseShellTests` sources in ../project.yml), so there is no module to import.
// Under SwiftPM (../Package.swift) it is part of the EnterpriseShellPort library, and
// this brings it in, the same way the other port tests do.
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif
// These pin the fail-closed containment behavior landed in #989: an absent/empty
// allowlist contains the managed browser to its launch origin only — never
// unrestricted — and the host match cannot be fooled by a look-alike domain.

final class ManagedAppContainmentTests: XCTestCase {
    func testAbsentAllowlistContainsToLaunchOriginOnly() {
        let permitted = ManagedAppContainment.permittedHosts(launchHost: "app.example.com", allowedDomains: nil)
        XCTAssertEqual(permitted, ["app.example.com"], "nil allowlist must still permit the launch origin")
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "app.example.com", permitted: permitted))
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "sub.app.example.com", permitted: permitted))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "evil.com", permitted: permitted),
                       "nil allowlist must NOT mean roam-anywhere")
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "other.example.com", permitted: permitted))
    }

    func testEmptyAllowlistIsNotUnrestricted() {
        let permitted = ManagedAppContainment.permittedHosts(launchHost: "app.example.com", allowedDomains: [])
        XCTAssertEqual(permitted, ["app.example.com"])
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "anywhere.com", permitted: permitted),
                       "empty allowlist is contained, not unrestricted")
    }

    func testAllowlistAddsHostsCaseInsensitively() {
        let permitted = ManagedAppContainment.permittedHosts(
            launchHost: "app.example.com", allowedDomains: ["auth.example.com", "CDN.EXAMPLE.NET"])
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "auth.example.com", permitted: permitted))
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "CDN.EXAMPLE.NET", permitted: permitted),
                      "matching is case-insensitive on both sides")
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "img.cdn.example.net", permitted: permitted))
    }

    func testLookalikeSuffixIsNotMatched() {
        let permitted = ManagedAppContainment.permittedHosts(launchHost: "example.com", allowedDomains: nil)
        // The dot boundary is what stops these — a bypass if `hasSuffix` were used raw.
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "notexample.com", permitted: permitted))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "example.com.attacker.com", permitted: permitted))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "evilexample.com", permitted: permitted))
    }

    func testHostlessLaunchWithNoAllowlistPermitsNothing() {
        let permitted = ManagedAppContainment.permittedHosts(launchHost: nil, allowedDomains: nil)
        XCTAssertTrue(permitted.isEmpty)
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "anything.com", permitted: permitted),
                       "no launch host and no allowlist → permit nothing (fail closed)")
    }

    func testBlankAllowlistEntryPermitsNothingNotEvenATrailingDotHost() {
        // A blank entry names no host. Left in the list it turned the subdomain rule into
        // `hasSuffix(".")`, which every trailing-dot host satisfies, and `"" == ""` permitted an empty host.
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "attacker.com.", permitted: [""]))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "x.attacker.com.", permitted: ["portal.example.com", ""]))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "", permitted: [""]))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "attacker.com.", permitted: [" "]))
        XCTAssertFalse(ManagedAppContainment.isPermitted(host: "", permitted: ["portal.example.com"]))
        XCTAssertEqual(ManagedAppContainment.permittedHosts(launchHost: "app.example.com", allowedDomains: ["", " "]),
                       ["app.example.com"], "blank allowlist entries are dropped")
        XCTAssertEqual(ManagedAppContainment.permittedHosts(launchHost: " ", allowedDomains: nil), [],
                       "a blank launch host is dropped")
        // Unchanged: exact, dot-boundary and case-insensitive matches still permit.
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "Portal.Example.com", permitted: ["portal.example.com", ""]))
        XCTAssertTrue(ManagedAppContainment.isPermitted(host: "a.portal.example.com", permitted: ["portal.example.com", ""]))
    }

    // MARK: Content rules — what a page may request, not only which pages it may open

    private struct Rule: Decodable {
        struct Trigger: Decodable {
            let urlFilter: String
            let ifDomain: [String]?
            enum CodingKeys: String, CodingKey { case urlFilter = "url-filter", ifDomain = "if-domain" }
        }
        struct Action: Decodable { let type: String }
        let trigger: Trigger
        let action: Action
    }

    private func rules(_ permitted: [String]) throws -> [Rule] {
        try JSONDecoder().decode([Rule].self, from: Data(ManagedAppContainment.contentRules(permitted: permitted).utf8))
    }

    /// Applies the rules the way WebKit does for a request made by a page that is itself
    /// permitted: in order, without regard to case, with `if-domain` met because it names the page.
    private func isBlocked(_ address: String, _ rules: [Rule]) throws -> Bool {
        var blocked = false
        for rule in rules {
            let filter = try NSRegularExpression(pattern: rule.trigger.urlFilter, options: [.caseInsensitive])
            let whole = NSRange(address.startIndex..., in: address)
            guard filter.firstMatch(in: address, range: whole) != nil else { continue }
            blocked = rule.action.type == "block"
        }
        return blocked
    }

    func testContentRulesLiftTheBlockForAPermittedHostAndItsSubdomains() throws {
        let list = try rules(["app.example.com", "cdn.example.net"])
        for address in [
            "https://app.example.com/", "https://app.example.com/a/b?c=d#e", "https://app.example.com:8443/x",
            "wss://app.example.com/live", "https://sub.app.example.com/", "https://a.b.app.example.com/x",
            "https://cdn.example.net/lib.js", "https://img.cdn.example.net/p.png",
            "blob:https://app.example.com/0f3c"
        ] {
            XCTAssertFalse(try isBlocked(address, list), address)
        }
    }

    func testContentRulesBlockEveryOtherAddressOnAPermittedPage() throws {
        let list = try rules(["app.example.com"])
        for address in [
            "https://other.test/", "https://example.com/", "https://other.example.com/",
            // The permitted host as the start or the end of another host, or with a dot replaced.
            "https://app.example.com.other.test/", "https://notapp.example.com/", "https://not-app.example.com/",
            "https://appxexample.com/", "https://app.examplexcom/",
            // The permitted host in the path, query, fragment or user name of another address.
            "https://other.test/app.example.com/", "https://other.test/https://app.example.com/",
            "https://other.test/?u=https://app.example.com/", "https://other.test/?.app.example.com/",
            "https://other.test/#.app.example.com/",
            "https://app.example.com@other.test/", "https://app.example.com:443@other.test/",
            "https://other.test:443/.app.example.com/", "blob:https://other.test/0f3c", "blob:null/0f3c"
        ] {
            XCTAssertTrue(try isBlocked(address, list), address)
        }
    }

    func testContentRulesNeverLookAtThePage() throws {
        let list = try rules(["app.example.com", "cdn.example.net"])
        XCTAssertEqual(list.map(\.action.type), ["block", "ignore-previous-rules", "ignore-previous-rules"])
        XCTAssertEqual(list.first?.trigger.urlFilter, ".*")
        XCTAssertTrue(list.allSatisfy { $0.trigger.ifDomain == nil }, "if-domain names the page, not the request")
    }

    func testContentRulesWithNoPermittedHostLiftNothing() throws {
        for permitted in [[], [""], [" "]] {
            let list = try rules(permitted)
            XCTAssertEqual(list.map(\.action.type), ["block"])
            XCTAssertTrue(try isBlocked("https://app.example.com/", list))
        }
    }

    func testContentRulesReadAWildcardEntryAsPlainText() throws {
        let list = try rules(["*", ".*"])
        XCTAssertTrue(try isBlocked("https://other.test/", list))
    }

    #if canImport(WebKit)
    /// WebKit refuses filter syntax that NSRegularExpression accepts, and the app then opens
    /// no page at all, so the real compiler has to accept these rules.
    @MainActor
    func testWebKitCompilesTheContentRules() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try XCTUnwrap(WKContentRuleListStore(url: folder))
        let compiled = expectation(description: "rules compiled")
        store.compileContentRuleList(
            forIdentifier: "containment-test",
            encodedContentRuleList: ManagedAppContainment.contentRules(permitted: ["app.example.com", "cdn-1.example.net"])
        ) { list, error in
            XCTAssertNil(error)
            XCTAssertNotNil(list)
            compiled.fulfill()
        }
        wait(for: [compiled], timeout: 30)
    }

    // MARK: Lockdown mode — what a page cannot use at all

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

    private final class Loaded: NSObject, WKNavigationDelegate {
        let done = XCTestExpectation(description: "page loaded")
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { done.fulfill() }
    }

    @MainActor
    private func look(with configuration: WKWebViewConfiguration) async throws -> [String: String] {
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: configuration)
        // The app asks the web view, which hands back a copy of what it was given.
        XCTAssertEqual(ManagedAppContainment.isLockedDown(view.configuration), ManagedAppContainment.isLockedDown(configuration))
        let loaded = Loaded()
        view.navigationDelegate = loaded
        view.loadHTMLString("<!doctype html><body></body>", baseURL: URL(string: "https://app.example.com/"))
        await fulfillment(of: [loaded.done], timeout: 60)
        let seen = try await view.callAsyncJavaScript(Self.lookEverywhere, arguments: [:], in: nil, contentWorld: .page)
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

    @MainActor
    func testNothingIsKept() {
        XCTAssertFalse(ManagedAppContainment.configuration().websiteDataStore.isPersistent)
    }
    #endif
}
