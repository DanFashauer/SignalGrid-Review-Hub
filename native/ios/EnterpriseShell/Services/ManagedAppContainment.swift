import Foundation
#if canImport(WebKit)
import WebKit
#endif

/// The pure host-containment policy for the in-app managed browser
/// (`ManagedAppViewController`), factored out so the safety-critical matching can be
/// unit-tested without a `WKWebView` or a running simulator.
///
/// FAIL CLOSED (golden rule 2): an absent or empty persona allowlist does NOT mean
/// "roam anywhere" — the permitted set is always the app's own launch origin plus any
/// allowlist, so an unconfigured or unknown persona is contained to the site the shell
/// deliberately opened, never unrestricted. The only empty set is a hostless launch URL
/// with no allowlist, which then permits nothing.
enum ManagedAppContainment {
    /// The hosts this managed app may reach: ALWAYS its launch origin, plus any persona
    /// `allowedDomains`. Lower-cased; empty only when `launchHost` is nil and no allowlist.
    static func permittedHosts(launchHost: String?, allowedDomains: [String]?) -> [String] {
        // A blank entry names no host, so it is dropped rather than carried into the match.
        ([launchHost].compactMap { $0 } + (allowedDomains ?? [])).filter { !isBlank($0) }.map { $0.lowercased() }
    }

    private static func isBlank(_ entry: String) -> Bool {
        entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Fail-closed host match: a request host is permitted only when it EXACTLY equals a
    /// permitted host or is a dot-boundary subdomain of one. The `"." + $0` boundary is
    /// what stops a look-alike (`notexample.com`, `example.com.attacker.com`) from
    /// matching `example.com`. An empty permitted set permits nothing, and so does a blank entry.
    static func isPermitted(host: String, permitted: [String]) -> Bool {
        let h = host.lowercased()
        // An empty request host and a blank permitted entry match nothing: the empty entry would
        // otherwise make `"." + ""` a suffix of every host written with a trailing dot.
        if h.isEmpty { return false }
        return permitted.contains { !isBlank($0) && (h == $0 || h.hasSuffix("." + $0)) }
    }

    /// The content rules for everything a page requests, not only the pages it opens: block
    /// every request, then lift that block with one rule per permitted host. Each lifting rule
    /// looks at the address of the REQUEST (`url-filter`). It does not use `if-domain`,
    /// which WebKit compares with the address of the page. An empty permitted set lifts nothing.
    static func contentRules(permitted: [String]) -> String {
        let block: [String: Any] = ["trigger": ["url-filter": ".*"], "action": ["type": "block"]]
        let lifts: [[String: Any]] = permitted.filter { !isBlank($0) }.map {
            ["trigger": ["url-filter": urlFilter(host: $0)], "action": ["type": "ignore-previous-rules"]]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: [block] + lifts),
              let rules = String(data: data, encoding: .utf8) else {
            // Fail closed: rules that cannot be written down block everything.
            return #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#
        }
        return rules
    }

    /// Matches an address whose host is `host` or a dot-boundary subdomain of it, as `isPermitted`
    /// does. The match starts at the scheme and ends at the slash after the host and an optional
    /// port, so the host in a user name, path or query of another address does not count. `blob:`
    /// is data the page made itself and carries the page's own host. WebKit accepts only part of
    /// the usual syntax: no `|`, no `{n}`, no `\d`.
    private static func urlFilter(host: String) -> String {
        "^(blob:)?[a-z]+://([^/?#@:]+\\.)?" + NSRegularExpression.escapedPattern(for: host) + "(:[0-9]+)?/"
    }
}

#if canImport(WebKit)
/// The settings every page in the in-app browser runs with.
extension ManagedAppContainment {
    /// Nothing is kept on the shared device, and WebKit's lockdown mode is on: no peer connections
    /// and no WebTransport, in the page, its frames and its workers. The mode also takes other
    /// interfaces away and makes scripts slower; native/ios/README.md says what that costs a page.
    @MainActor
    static func configuration() -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        if #available(iOS 16.0, macOS 13.0, *) {
            let page = WKWebpagePreferences()
            page.isLockdownModeEnabled = true
            configuration.defaultWebpagePreferences = page
        }
        return configuration
    }

    /// The browser itself: these settings, and no preview when a link is held down. WebKit
    /// has previews on, and Apple's page on `allowsLinkPreview` says they do not keep people in the app.
    @MainActor
    static func webView() -> WKWebView {
        let view = WKWebView(frame: .zero, configuration: configuration())
        view.allowsLinkPreview = false
        return view
    }

    /// FAIL CLOSED: whether lockdown mode is really on. Before iOS 16 it does not exist, so this is
    /// false there and the browser opens no page.
    @MainActor
    static func isLockedDown(_ configuration: WKWebViewConfiguration) -> Bool {
        guard #available(iOS 16.0, macOS 13.0, *) else { return false }
        return configuration.defaultWebpagePreferences.isLockdownModeEnabled
    }
}
#endif
