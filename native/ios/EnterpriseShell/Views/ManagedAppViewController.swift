import UIKit
import WebKit

/// In-app, kiosk-contained browser for web-based enterprise apps.
///
/// After authentication the device must stay NATIVE and contained inside
/// EnterpriseShell — launching a web app must not hand off to the external Safari
/// app, which would let a user leave the locked shared-device kiosk. Web apps load
/// here in a `WKWebView` with minimal kiosk chrome (title + Done); only true
/// native/deep-link apps launch through the OS via AppLauncher.
final class ManagedAppViewController: UIViewController {
    private let app: EnterpriseApp
    private let url: URL
    /// Persona-scoped host allowlist for this contained browser. `nil`/empty adds no
    /// host: the browser then keeps to the site it was opened with (`permittedHosts`).
    private let allowedDomains: [String]?
    /// Persona copy/paste policy. When false, selection + copy are disabled inside
    /// the managed page (review finding): wiping the pasteboard at teardown does not
    /// enforce the advertised IN-SESSION restriction — a holder could copy web-app
    /// content and paste it into another permitted app before logout.
    private let allowCopyPaste: Bool
    /// Per-session isolation on a SHARED device: `webView()` makes one with an ephemeral
    /// (non-persistent) website data store, which keeps cookies, localStorage and cache in
    /// memory only, so nothing a web app writes survives to the next badge holder. Tearing
    /// down this VC drops the store entirely — the previous holder's authenticated web
    /// session cannot be reopened.
    private let webView = ManagedAppContainment.webView()
    private let progress = UIActivityIndicatorView(style: .medium)

    /// `allowCopyPaste` defaults to FALSE. It was `true`, so any call site that simply did not
    /// pass the argument got the permissive answer — the restriction was opt-in at the very
    /// place it is meant to be enforced. The restrictive default is the safe one to forget.
    init(app: EnterpriseApp, url: URL, allowedDomains: [String]? = nil, allowCopyPaste: Bool = false) {
        self.app = app
        self.url = url
        self.allowedDomains = allowedDomains
        self.allowCopyPaste = allowCopyPaste
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        // Kiosk top bar: app name + Done (no Safari escape affordances).
        let bar = UIView()
        bar.backgroundColor = .secondarySystemBackground
        bar.translatesAutoresizingMaskIntoConstraints = false

        let title = UILabel()
        title.text = app.displayName
        title.font = SG.sans(17, .semibold)
        title.adjustsFontForContentSizeCategory = true
        title.textAlignment = .center
        // Same defect, same fix as HostAppViewController's top bar: a scaling label in a
        // fixed 48pt bar truncates at accessibility text sizes. The sibling bar was left
        // behind once already (CLAUDE.md, the bash-3.2 idiom that did not generalize).
        title.numberOfLines = 0
        title.translatesAutoresizingMaskIntoConstraints = false

        let done = UIButton(type: .system)
        done.setTitle("Done", for: .normal)
        done.titleLabel?.font = SG.sans(17, .semibold)
        done.titleLabel?.adjustsFontForContentSizeCategory = true
        done.titleLabel?.numberOfLines = 1
        done.titleLabel?.adjustsFontSizeToFitWidth = true
        done.titleLabel?.minimumScaleFactor = 0.7
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        done.translatesAutoresizingMaskIntoConstraints = false
        // The title yields before the exit control does.
        done.setContentCompressionResistancePriority(.required, for: .horizontal)
        title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        progress.translatesAutoresizingMaskIntoConstraints = false
        progress.hidesWhenStopped = true

        view.addSubview(bar)
        bar.addSubview(title)
        bar.addSubview(done)
        view.addSubview(webView)
        view.addSubview(progress)

        NSLayoutConstraint.activate(CompactBarLayout.heightConstraints(for: bar, minimum: 48))
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            title.centerXAnchor.constraint(equalTo: bar.centerXAnchor),
            title.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            title.topAnchor.constraint(greaterThanOrEqualTo: bar.topAnchor, constant: 6),
            title.bottomAnchor.constraint(lessThanOrEqualTo: bar.bottomAnchor, constant: -6),
            title.leadingAnchor.constraint(greaterThanOrEqualTo: bar.leadingAnchor, constant: 16),
            title.trailingAnchor.constraint(lessThanOrEqualTo: done.leadingAnchor, constant: -8),
            done.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
            done.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            done.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
            done.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            done.topAnchor.constraint(greaterThanOrEqualTo: bar.topAnchor, constant: 4),
            done.bottomAnchor.constraint(lessThanOrEqualTo: bar.bottomAnchor, constant: -4),

            webView.topAnchor.constraint(equalTo: bar.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            progress.centerXAnchor.constraint(equalTo: webView.centerXAnchor),
            progress.centerYAnchor.constraint(equalTo: webView.centerYAnchor)
        ])

        if !allowCopyPaste {
            // Document-start script in all frames: disable selection and swallow
            // copy/cut events so the standard Copy menu has nothing to act on.
            let js = """
            (function () {
              var s = document.createElement('style');
              s.textContent = '* { -webkit-user-select: none !important; user-select: none !important; }';
              (document.head || document.documentElement).appendChild(s);
              ['copy', 'cut'].forEach(function (t) {
                document.addEventListener(t, function (e) { e.preventDefault(); }, true);
              });
            })();
            """
            webView.configuration.userContentController.addUserScript(
                WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }

        TypingWatch { SessionStateManager.shared.userDidInteract() }
            .watchPages(of: webView.configuration.userContentController)

        #if SCREEN_LAYOUT_TESTS && targetEnvironment(simulator)
        if ScreenLayoutTestHost.isEnabled { return }
        #endif
        progress.startAnimating()
        loadWithDomainContainment()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !ManagedAppContainment.isLockedDown(webView.configuration), presentedViewController == nil {
            refuseToOpen("managed_app_lockdown_unavailable")
        }
    }

    /// The hosts this managed app may reach: ALWAYS its own launch origin, plus any
    /// persona `allowedDomains`. FAIL CLOSED (golden rule 2): an absent or empty
    /// allowlist does NOT mean "roam anywhere" — it yields just the launch origin, so an
    /// unconfigured persona is contained to the site the shell deliberately opened, never
    /// unrestricted. Empty only when the launch URL is itself hostless (about:/data:),
    /// which then loads nothing rather than everything.
    private func permittedHosts() -> [String] {
        ManagedAppContainment.permittedHosts(launchHost: url.host, allowedDomains: allowedDomains)
    }

    /// Enforce `permittedHosts()` on ALL web traffic, not just top-level navigation
    /// (review finding): `decidePolicyFor` governs navigations only, so a script on an
    /// allowed page could still fetch/XHR/beacon session data to any origin. A
    /// WKContentRuleList blocks every request whose own address is not permitted at the
    /// resource layer. FAIL CLOSED: containment is ALWAYS applied (launch origin + any
    /// allowlist); nothing loads until the rules are compiled and attached, and if
    /// compilation fails the page is not loaded at all rather than loaded unrestricted.
    private func loadWithDomainContainment() {
        guard ManagedAppContainment.isLockedDown(webView.configuration) else { return } // said in viewDidAppear
        let rules = ManagedAppContainment.contentRules(permitted: permittedHosts())
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "managed-app-domain-allowlist-\(app.appId)",
            encodedContentRuleList: rules
        ) { [weak self] list, error in
            guard let self = self else { return }
            DispatchQueue.main.async {
                guard let list = list, error == nil else {
                    self.refuseToOpen("managed_app_content_rules_failed")
                    return
                }
                self.webView.configuration.userContentController.add(list)
                self.webView.load(URLRequest(url: self.url))
            }
        }
    }

    private func refuseToOpen(_ error: String) {
        progress.stopAnimating()
        AuditLogger.shared.log(event: .error, metadata: ["error": error, "app": app.appId])
        let alert = UIAlertController(
            title: "App unavailable",
            message: "The web containment policy for this app could not be applied, so the app was not opened (fail closed).",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.dismiss(animated: true) })
        present(alert, animated: true)
    }

    @objc private func close() {
        // Any interaction (including closing an app) counts as activity.
        SessionStateManager.shared.userDidInteract()
        dismiss(animated: true)
    }
}

extension ManagedAppViewController: WKNavigationDelegate {
    /// Contain navigation to `permittedHosts()`. Without this, a link, redirect, or
    /// script-driven navigation could carry the user OUT of the intended enterprise
    /// origin while still inside the kiosk browser — the same escape Safari/other
    /// apps are MDM-blocked to prevent. The app's own launch origin is always
    /// permitted; a persona allowlist adds further hosts. FAIL CLOSED: an absent or
    /// empty allowlist contains to the launch origin only, never unrestricted.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let host = navigationAction.request.url?.host?.lowercased() else {
            // Hostless (about:blank, data:) — not an origin escape; allow.
            decisionHandler(.allow)
            return
        }
        let ok = ManagedAppContainment.isPermitted(host: host, permitted: permittedHosts())
        decisionHandler(ok ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        progress.stopAnimating()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        progress.stopAnimating()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        progress.stopAnimating()
    }
}
