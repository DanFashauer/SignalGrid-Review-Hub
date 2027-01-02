import UIKit
import LocalAuthentication

private final class PaddedLabel: UILabel {
    private let insets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: insets))
    }

    override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines numberOfLines: Int) -> CGRect {
        let rect = super.textRect(forBounds: bounds.inset(by: insets), limitedToNumberOfLines: numberOfLines)
        return rect.inset(by: UIEdgeInsets(top: -insets.top, left: -insets.left,
                                          bottom: -insets.bottom, right: -insets.right))
    }
}

/// The invisible embedded flow, native — and vertical-agnostic.
///
/// The product's design law (`EMBEDDED_UX_PRINCIPLE.md`): the worker only ever
/// sees THEIR OWN app, deliberately not SignalGrid-branded. The trust layer runs
/// underneath. Non-sensitive actions run with no friction (`allow` → auto); a
/// sensitive action is HELD until the worker satisfies a native step-up (Face ID /
/// Touch ID) AND confirms in the app's own dialog (`step_up` → `assist` →
/// `applied`); a restricted/denied action is blocked and the app shows ITS OWN
/// message. Decisions come from `AppWorkflows` — the native port of the real
/// `@workspace/app-workflows` planner.
///
/// The behavior is identical across industries — only the app, the subject, and
/// who confirms change. This VC is config-driven so the same gate renders a
/// clinical chart or a warehouse handheld with no branching in the flow logic.
final class HostAppViewController: UIViewController {

    // MARK: - Config

    struct ScriptedStep {
        let key: String
        let label: String
        var hostHold: String = ""      // shown while HELD for a step-up
        var hostDone: String = ""      // shown when the action completes
        var hostBlocked: String = ""   // the app's OWN message on restrict/deny
        var confirmTitle: String = ""  // the app's own confirmation dialog title
    }

    /// The session-scoped verdict, computed once from the LIVE signal + location
    /// context (posture + deployment zone + demo injection) and routed through
    /// `DecisionService` (the control plane; the on-device engine only in the simulator demo).
    /// The per-action difference (auto vs assist vs blocked) comes from the action's
    /// risk tier via `AppWorkflows`, not from per-step signals.
    private lazy var answers = AnswerGate(now: { [weak self] in self?.monotonicSeconds() ?? 0 },
                                          state: { [weak self] in self?.liveState().text ?? "gone" })
    /// Monotonic evaluation generation — only the latest may publish its verdict.
    private var evalGeneration = 0
    /// The first answer that counts has opened the screen. Not "the first question": a posture
    /// change can supersede that one, and the screen still has to start.
    private var opened = false
    private func currentDecision() -> DecisionResult {
        answers.decision ?? DecisionResult(
            outcome: .step_up, reasonCodes: ["DECISION_PENDING"],
            explanation: "Evaluating device trust…", source: .onDevice)
    }
    /// Keeps running while the device sleeps, and nobody can set it.
    private func monotonicSeconds() -> Double {
        Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000
    }
    /// The control plane is configured and gave no answer. Not a verdict about the
    /// worker, so the step is not used up: the next tap asks again.
    private func isUnanswered(_ d: DecisionResult) -> Bool {
        d.reasonCodes.contains(DecisionServiceProvider.unansweredReason)
    }
    /// Run `action` on an answer that is still good; ask again first when it is not
    /// (`AnswerGate.run`). The gate looks at the live state too: the poll may be 2 s behind.
    private func withFreshDecision(_ action: @escaping () -> Void) {
        let run = answers.run(action)
        guard run != .ran else { return }
        primaryButton.isEnabled = false
        showBanner("Checking this device…", kind: .hold)
        if run == .mustAsk { evaluateSessionDecision(reason: "before_action") }
    }
    /// Simulator-only stand-ins for posture that can't be toggled from simctl
    /// (`UIScreen.isCaptured`, token expiry, security lockout), so the live
    /// re-evaluation path can be demonstrated. Always false on device.
    private var simulatedScreenCapture = false
    private var simulatedStale = false
    private var simulatedLockout = false
    private var posturePollTimer: Timer?

    struct HostAppConfig {
        let integration: AppWorkflows.AppIntegration
        let appName: String
        let appInitial: String
        let brandColor: UIColor
        let whoLabel: String
        let subjectTitle: String
        let subjectMeta: String
        let steps: [ScriptedStep]
    }

    private let config: HostAppConfig
    private var confirmer: String { AppWorkflows.confirmer(for: config.integration) }

    init(config: HostAppConfig) {
        self.config = config
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - Flow state

    private enum FlowState { case idle, awaitingStepUp, awaitingConfirm, finished }
    private var flow: FlowState = .idle
    private var stepIndex = 0
    /// Whether a REAL native device-owner authentication completed for the action
    /// currently being confirmed. This is the only proof of step-up; the confirm
    /// path must never infer step-up from the re-evaluated outcome, or a posture
    /// escalation that happens while the confirm dialog is open would release the
    /// action with no authentication at all. Reset per action in `primaryTapped`,
    /// set true only in `stepUpSatisfied`.
    private var nativeStepUpCompleted = false
    private var currentStep: ScriptedStep? { stepIndex < config.steps.count ? config.steps[stepIndex] : nil }

    // MARK: - UI

    private let scrollView = UIScrollView()
    private let stack = UIStackView()
    private let rowsStack = UIStackView()
    private let hostBanner = PaddedLabel()
    private let primaryButton = UIButton(type: .system)
    private var topBarBottom: NSLayoutYAxisAnchor!
    private var appBarBottom: NSLayoutYAxisAnchor!
    private let appBarWhoLabel = UILabel()
    private var appBarInlineConstraints: [NSLayoutConstraint] = []
    private var appBarStackedConstraints: [NSLayoutConstraint] = []

    private var glassVisible = false
    private let glassPanel = UIView()
    private let glassAction = UILabel()
    private let glassVerdict = UILabel()
    private let glassBody = UILabel()
    private let glassWhy = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.965, green: 0.973, blue: 0.984, alpha: 1)
        buildTopBar()
        buildAppBar()
        buildBody()
        buildGlassPanel()
        renderStep()
        primaryButton.isEnabled = false   // held until the session verdict resolves
        #if SCREEN_LAYOUT_TESTS && targetEnvironment(simulator)
        if ScreenLayoutTestHost.isEnabled { return }
        #endif
        AuditLogger.shared.log(event: .appLaunched, metadata: [
            "appId": config.integration.id, "mode": "embedded_assist"])
        // Posture is live for the WHOLE session: screen recording (event), session
        // state/freshness and security lockout (notification + a time-based poll) all
        // re-evaluate the gate mid-session. See checkPostureChange.
        NotificationCenter.default.addObserver(
            self, selector: #selector(screenCaptureDidChange),
            name: UIScreen.capturedDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(sessionStateDidChange),
            name: .sessionStateDidChange, object: nil)
        evaluateSessionDecision()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        posturePollTimer?.invalidate()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory {
            updateAppBarLayout()
        }
    }

    // MARK: - Live session decision (signals + location → verdict)

    /// Gather the live context, resolve the decision service, evaluate, cache the
    /// verdict. The first answer releases the UI + starts the demo; on a later
    /// re-evaluation (posture changed mid-session) it reflects the new verdict.
    /// Runs the async decision off the tap path so the synchronous flow is unchanged.
    private func evaluateSessionDecision(reason: String = "session_open") {
        let live = liveState()   // read once: the question and its stamp are about the same moment
        let ctx = buildEnvironmentContext(live)
        let identityRef = backendIdentityRef(live)
        let device = live.device
        // Tri-state (review finding): a REFUSED backend is a tenant authority that
        // exists and cannot be reached — it must never resolve to the on-device
        // engine as if no backend were configured. Its service throws, so the shell
        // refuses, exactly like an unreachable one.
        let service: DecisionService
        switch BackendService.configuration {
        case .refused(let error):
            service = UnavailableDecisionService(error: error)
        case .absent:
            // No control plane at all: nobody approved anything, so this refuses. The
            // simulator DEMO is the one exception, because DemoMode IS the stand-in control
            // plane everywhere else in the shell (session start/end answer from it too).
            var demo = false
            #if targetEnvironment(simulator)
            demo = DemoMode.isEnabled
            #endif
            service = DecisionServiceProvider.resolve(backendURL: nil, bearerToken: nil, demo: demo)
        case .configured:
            service = DecisionServiceProvider.resolve(
                backendURL: live.server, bearerToken: configuredBackendToken)
        }
        // Version each evaluation (review finding): overlapping remote evaluations
        // each capture a different ctx, and whichever finished LAST used to win —
        // so an older healthy result could overwrite a newer restrictive one and
        // re-open auto actions against the current risk signal. Only the latest
        // generation may publish; superseded results are discarded (audited).
        evalGeneration += 1
        let gen = evalGeneration
        let question = answers.ask(about: live.text)
        Task { @MainActor in
            let previous = self.answers.decision?.outcome
            let answer = await AccessDecision.evaluate(
                ctx, integration: config.integration,
                identityRef: identityRef,
                device: device,
                via: service)
            guard gen == self.evalGeneration else {
                AuditLogger.shared.log(event: .assistActionEvaluated, metadata: [
                    "scope": "session", "trigger": reason,
                    "outcome": answer.outcome.rawValue,
                    "superseded": "true"])
                return
            }
            // The state changed while the answer was on its way, and no poll has seen it yet.
            // The answer releases nothing, and a waiting action waits for the next one.
            guard let result = self.answers.publish(answer, to: question) else {
                AuditLogger.shared.log(event: .assistActionEvaluated, metadata: [
                    "scope": "session", "trigger": reason,
                    "outcome": answer.outcome.rawValue,
                    "superseded": "true"])
                self.evaluateSessionDecision(reason: "changed_while_asking")
                return
            }
            AuditLogger.trace(.hostApp, outcome: result.outcome.rawValue,
                              decisionId: result.decisionId, reasons: result.reasonCodes,
                              noZoneRule: ctx.zoneRule == .declaredNone)
            AuditLogger.shared.log(event: .assistActionEvaluated, metadata: [
                "scope": "session", "trigger": reason,
                "outcome": result.outcome.rawValue,
                "reason": result.reasonCodes.joined(separator: "|"),
                "source": result.source.rawValue,
                "decisionId": result.decisionId ?? "none"])
            if !self.opened {
                self.opened = true
                self.renderStep()
                self.scheduleDemoPostureChangesIfNeeded()
                self.startPosturePoll()
                self.startAutoDemoIfNeeded()
                self.scheduleDemoTapIfNeeded()
            } else {
                self.applyReevaluation(previous: previous, result: result)
            }
            // No await between `publish` and this: the action reads the answer just checked.
            // Gone without `close()` (the session ended, the shell shows another screen): nothing runs.
            guard let waiting = self.answers.takeWaiting(), self.viewIfLoaded?.window != nil else { return }
            self.showBanner("", kind: .ok)              // "Checking…" is over; the action says the rest
            waiting()
        }
    }

    // MARK: - Live posture change detection

    /// Live inputs, from what iOS genuinely exposes (+ simulator stand-ins): the posture, whose
    /// session it is, and the company's settings. The session is read once, so all of its fields are about the same one.
    private func liveState() -> LiveState {
        let session = SessionStateManager.shared.currentSession
        let lockedOut = (SecurityManager.shared.getSecurityStatus()["isLockedOut"] as? Bool) ?? false
        return LiveState(screenCaptured: UIScreen.main.isCaptured || simulatedScreenCapture,
                         stale: (session?.isExpired ?? true) || simulatedStale,
                         lockedOut: lockedOut || simulatedLockout,
                         sessionId: session?.sessionId, userId: session?.userId,
                         zoneRule: KioskConfig.zoneRule, device: backendDevice, server: configuredBackendURL)
    }

    /// The single, deduped entry point: re-evaluate the gate ONLY when a posture
    /// input actually changed since the last evaluation. Fed by the screen-capture
    /// event, the session-state notification, and the time-based poll.
    private func checkPostureChange(reason: String) {
        guard answers.stateChanged else { return }
        evaluateSessionDecision(reason: reason)
    }

    /// `UIScreen.isCaptured` flipped (real recording/mirroring) or the sim stand-in fired.
    @objc private func screenCaptureDidChange() { checkPostureChange(reason: "screen_capture_changed") }

    /// The session state/freshness changed (token refresh, activity, expiry-driven transition).
    @objc private func sessionStateDidChange() { checkPostureChange(reason: "session_state_changed") }

    /// Freshness (token expiry) and lockout are time-based with no event, so poll for
    /// them; `stateChanged` makes this a no-op until something actually changes.
    private func startPosturePoll() {
        posturePollTimer?.invalidate()
        posturePollTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            self?.checkPostureChange(reason: "posture_poll")
        }
    }

    /// Reflect a mid-session verdict change in the host app's OWN UI (SignalGrid
    /// never appears). Subsequent actions already read the refreshed verdict via
    /// `currentDecision()`, so this only surfaces the change and refreshes controls.
    private func applyReevaluation(previous: AppWorkflows.DecisionOutcome?, result: DecisionResult) {
        guard previous != result.outcome else { return }
        let why = result.reasonCodes.joined(separator: " · ")
        let tightened = result.outcome != .allow
        setGlass("session", result.outcome.rawValue, why,
                 tightened
                 ? "Posture changed mid-session → the gate tightened live. Actions are re-evaluated against the new verdict."
                 : "Posture recovered mid-session → the gate re-opened. Trusted actions run again.")
        showBanner(postureBanner(tightened: tightened, reasons: result.reasonCodes),
                   kind: tightened ? .blocked : .ok)
        if flow == .idle { renderStep() }
    }

    /// The host app's OWN messages: a setting is missing, and nobody could be asked.
    private static let notSetUpBanner = "This device is not set up yet. Your administrator needs to set ExpectedZone."
    private static let unansweredBanner = "No connection to check this device. Nothing was done — try again."

    /// The host app's OWN message for a posture change, derived from the reason codes
    /// (never mentions SignalGrid).
    private func postureBanner(tightened: Bool, reasons: [String]) -> String {
        guard tightened else { return "Device posture recovered — access restored." }
        if reasons.contains(DecisionServiceProvider.unansweredReason) { return Self.unansweredBanner }
        if reasons.contains("POSTURE_STALE") || reasons.contains("STATE_FRESHNESS_FAILURE") {
            return "Device check-in is stale — some actions now require re-verification."
        }
        if reasons.contains("SECURITY_RISK_ESCALATION") { return "Security risk detected — some actions are now unavailable." }
        if reasons.contains("DEVICE_NON_COMPLIANT") { return "Device is out of compliance — some actions are now unavailable." }
        if reasons.contains(AccessDecision.zoneRuleNotDeclared) { return Self.notSetUpBanner }
        if reasons.contains("ZONE_MISMATCH") || reasons.contains("ZONE_UNKNOWN") { return "Device is outside its authorized zone — access denied." }
        return "Device posture changed — some actions are now unavailable."
    }

    /// Simulator-only: flip a posture stand-in after a delay so each live
    /// re-evaluation trigger can be captured in a screenshot walk
    /// (`-DemoScreenCaptureAfter` / `-DemoStaleAfter` / `-DemoLockoutAfter`).
    private func scheduleDemoPostureChangesIfNeeded() {
        #if targetEnvironment(simulator)
        scheduleDemoFlip(DemoMode.screenCaptureAfter, reason: "screen_capture_changed") { $0.simulatedScreenCapture = true }
        scheduleDemoFlip(DemoMode.staleAfter, reason: "session_stale") { $0.simulatedStale = true }
        scheduleDemoFlip(DemoMode.lockoutAfter, reason: "lockout_engaged") { $0.simulatedLockout = true }
        #endif
    }

    /// Simulator-only: tap the primary button once, some seconds after the host app
    /// opened (`-DemoTapAfter 65`), so that an action on an old answer can be tried
    /// without a hand on the screen.
    private func scheduleDemoTapIfNeeded() {
        #if targetEnvironment(simulator)
        guard let after = DemoMode.tapAfter else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + after) { [weak self] in self?.primaryTapped() }
        #endif
    }

    #if targetEnvironment(simulator)
    private func scheduleDemoFlip(_ after: TimeInterval?, reason: String, _ flip: @escaping (HostAppViewController) -> Void) {
        guard let after = after, after > 0 else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + after) { [weak self] in
            guard let self = self else { return }
            flip(self)
            self.checkPostureChange(reason: reason)
        }
    }
    #endif

    /// Build the live context from the posture iOS genuinely exposes, the deployment
    /// zone, and (simulator-only) demo injection for conditions iOS can't sense.
    private func buildEnvironmentContext(_ live: LiveState) -> SignalContext.EnvironmentContext {

        // Fail-closed on location: with NO trusted location source wired on a real
        // device, the detected zone is UNKNOWN (nil), so LocationGate denies rather
        // than granting on a fabricated match. Hard-coding detected == expected here
        // would erase the zone restriction for every physical deployment (an
        // unknown/mismatched-zone deny that never fires). Production must derive the
        // detected zone from a trusted source (geofence / MDM-provisioned deployment
        // metadata); until then, unknown → deny is the honest posture for every device
        // whose company names a zone. `none` is the company saying that it has no zone rule
        // for this device: the app then claims nothing about the place and asks the server.
        // A setting that is missing is not `none`; it is refused (`ZoneRule`).
        var zoneRule = live.zoneRule
        var detectedZone: String? = nil
        var injected: Set<String> = []
        // Fail-closed on posture too: with no real device-compliance/management source
        // wired on a physical device, posture is NOT positively observed, so the engine
        // must not be told `device.posture_observed` (which is its base allow evidence). A
        // server's live reading may stand in for it: `DecisionServiceProvider.signals(for:_:)`.
        var postureObserved = false
        #if targetEnvironment(simulator)
        // Simulator-only: DemoMode injects the zones AND the compliance/management
        // posture iOS cannot sense, so the demo can exercise match / mismatch / unknown
        // deterministically — and posture IS positively sourced (from the demo).
        // `-DemoPhoneValues` leaves all of it as a real phone has it.
        if !DemoMode.phoneValues {
            zoneRule = .zone(DemoMode.location)
            detectedZone = DemoMode.zone ?? DemoMode.location
            injected = DemoMode.injectedSignals
            postureObserved = true
        }
        #endif

        return SignalContext.EnvironmentContext(
            authenticated: live.sessionId != nil,
            zoneRule: zoneRule,
            detectedZone: detectedZone,
            screenCaptured: live.screenCaptured,
            sessionStale: live.stale,
            lockedOut: live.lockedOut,
            injected: injected,
            postureObserved: postureObserved)
    }

    /// One resolver for every build: `BackendService.resolveBaseURL()` already
    /// orders managed config → `-DemoBackendURL` (simulator, loopback only) →
    /// `BACKEND_BASE_URL`, and nil is a refusal. A device build used to be
    /// pinned to nil here even when an MDM had configured a control plane.
    private var configuredBackendURL: URL? {
        BackendService.baseURL
    }

    private var configuredBackendToken: String? {
        BackendService.tenantBearerToken
    }

    /// Refs sent to the control plane. Real refs come from the session/device; a demo
    /// may override with tenant-seeded refs so a real control-plane verdict is returned.
    private func backendIdentityRef(_ live: LiveState) -> String {
        #if targetEnvironment(simulator)
        if let id = DemoMode.backendIdentity, !id.isEmpty { return id }
        #endif
        return live.userId ?? "operator"
    }
    private var backendDevice: DeviceName {
        #if targetEnvironment(simulator)
        // A launch argument, so never a name "from outside".
        if let d = DemoMode.backendDevice, !d.isEmpty { return DeviceName(ref: d, givenFromOutside: false) }
        #endif
        return KioskConfig.deviceName
    }

    // MARK: - Top bar (kiosk containment, matches ManagedAppViewController)

    private func buildTopBar() {
        let bar = UIView()
        bar.backgroundColor = .secondarySystemBackground
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)

        let title = UILabel()
        title.text = config.appName
        title.font = SG.sans(17, .semibold)
        title.adjustsFontForContentSizeCategory = true
        // Scaling text needs somewhere to go (CLAUDE.md, iOS specifics): the label may
        // wrap. The bar prefers its floor but can grow to hold larger text.
        // At `accessibility-extra-large` a required fixed height truncated this.
        title.numberOfLines = 0
        title.textAlignment = .center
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
        // The title yields before the Done control does — a bar that drops its exit is
        // a kiosk with no way out.
        done.setContentCompressionResistancePriority(.required, for: .horizontal)
        title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        bar.addSubview(title); bar.addSubview(done)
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
        ])

        // The "behind the glass" operator instrumentation is a SIMULATOR-ONLY demo
        // affordance. On a real device the worker must never see SignalGrid — the
        // reveal toggle is compiled out entirely (the panel is unreachable), so it
        // cannot be used to break the invisible-gate containment.
        #if targetEnvironment(simulator)
        let eye = UIButton(type: .system)
        eye.setImage(UIImage(systemName: "eye"), for: .normal)
        eye.addTarget(self, action: #selector(toggleGlass), for: .touchUpInside)
        eye.translatesAutoresizingMaskIntoConstraints = false
        bar.addSubview(eye)
        NSLayoutConstraint.activate([
            eye.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
            eye.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            // The title's leading floor above is bar+16 — the eye's own position — so a
            // title wide enough to reach it would sit on top of the toggle once the
            // label is allowed to grow. Simulator-only, like the toggle.
            title.leadingAnchor.constraint(greaterThanOrEqualTo: eye.trailingAnchor, constant: 8),
        ])
        #endif

        topBarBottom = bar.bottomAnchor
    }

    private func buildAppBar() {
        let appBar = UIView()
        appBar.backgroundColor = config.brandColor
        appBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(appBar)

        let logo = UILabel()
        logo.text = config.appInitial
        logo.textColor = .white
        logo.font = SG.sans(15, .heavy)
        logo.adjustsFontForContentSizeCategory = true
        logo.textAlignment = .center
        // A 28pt chip is a graphic, not a row: the initial shrinks to stay inside it
        // rather than the chip growing and deforming the bar.
        logo.adjustsFontSizeToFitWidth = true
        logo.minimumScaleFactor = 0.5
        logo.backgroundColor = UIColor.white.withAlphaComponent(0.22)
        logo.layer.cornerRadius = 6
        logo.clipsToBounds = true
        logo.translatesAutoresizingMaskIntoConstraints = false

        let name = UILabel()
        name.text = config.appName
        name.textColor = .white
        name.font = SG.sans(16, .bold)
        name.adjustsFontForContentSizeCategory = true
        name.numberOfLines = 0
        name.translatesAutoresizingMaskIntoConstraints = false

        let who = appBarWhoLabel
        who.text = config.whoLabel
        who.textColor = UIColor.white.withAlphaComponent(0.85)
        who.font = SG.sans(12, .regular)
        who.adjustsFontForContentSizeCategory = true
        who.numberOfLines = 0
        who.translatesAutoresizingMaskIntoConstraints = false
        // `who` is the identity line; it wins the horizontal squeeze, `name` wraps.
        who.setContentCompressionResistancePriority(.required, for: .horizontal)
        name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        appBar.addSubview(logo); appBar.addSubview(name); appBar.addSubview(who)
        NSLayoutConstraint.activate(CompactBarLayout.heightConstraints(for: appBar, minimum: 52))
        NSLayoutConstraint.activate([
            appBar.topAnchor.constraint(equalTo: topBarBottom),
            appBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            appBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            logo.leadingAnchor.constraint(equalTo: appBar.leadingAnchor, constant: 16),
            logo.centerYAnchor.constraint(equalTo: appBar.centerYAnchor),
            logo.widthAnchor.constraint(equalToConstant: 28),
            logo.heightAnchor.constraint(equalToConstant: 28),
            name.leadingAnchor.constraint(equalTo: logo.trailingAnchor, constant: 10),
        ])
        appBarInlineConstraints = [
            name.centerYAnchor.constraint(equalTo: appBar.centerYAnchor),
            name.topAnchor.constraint(greaterThanOrEqualTo: appBar.topAnchor, constant: 6),
            name.bottomAnchor.constraint(lessThanOrEqualTo: appBar.bottomAnchor, constant: -6),
            name.trailingAnchor.constraint(lessThanOrEqualTo: who.leadingAnchor, constant: -8),
            who.trailingAnchor.constraint(equalTo: appBar.trailingAnchor, constant: -16),
            who.centerYAnchor.constraint(equalTo: appBar.centerYAnchor),
            who.topAnchor.constraint(greaterThanOrEqualTo: appBar.topAnchor, constant: 6),
            who.bottomAnchor.constraint(lessThanOrEqualTo: appBar.bottomAnchor, constant: -6),
        ]
        appBarStackedConstraints = [
            name.topAnchor.constraint(equalTo: appBar.topAnchor, constant: 8),
            name.trailingAnchor.constraint(lessThanOrEqualTo: appBar.trailingAnchor, constant: -16),
            who.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 4),
            who.leadingAnchor.constraint(equalTo: name.leadingAnchor),
            who.trailingAnchor.constraint(lessThanOrEqualTo: appBar.trailingAnchor, constant: -16),
            who.bottomAnchor.constraint(equalTo: appBar.bottomAnchor, constant: -8),
        ]
        updateAppBarLayout()
        appBarBottom = appBar.bottomAnchor
    }

    private func updateAppBarLayout() {
        NSLayoutConstraint.deactivate(appBarInlineConstraints + appBarStackedConstraints)
        let stacked = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        appBarWhoLabel.setContentCompressionResistancePriority(stacked ? .defaultLow : .required,
                                                              for: .horizontal)
        NSLayoutConstraint.activate(stacked ? appBarStackedConstraints : appBarInlineConstraints)
    }

    private func buildBody() {
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scrollView)
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: appBarBottom),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.topAnchor.constraint(equalTo: scrollView.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: scrollView.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scrollView.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scrollView.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scrollView.widthAnchor, constant: -32),
        ])

        // Subject card (synthetic — patient / order / asset, no PII).
        let card = cardView()
        let subjTitle = UILabel()
        subjTitle.text = config.subjectTitle
        subjTitle.font = SG.sans(17, .bold)
        subjTitle.adjustsFontForContentSizeCategory = true
        let subjMeta = UILabel()
        subjMeta.text = config.subjectMeta
        subjMeta.font = SG.sans(12)
        subjMeta.adjustsFontForContentSizeCategory = true
        subjMeta.textColor = .secondaryLabel
        subjMeta.numberOfLines = 0
        let cardStack = UIStackView(arrangedSubviews: [subjTitle, subjMeta])
        cardStack.axis = .vertical
        cardStack.spacing = 2
        cardStack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(cardStack)
        NSLayoutConstraint.activate([
            cardStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            cardStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            cardStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            cardStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12),
        ])
        stack.addArrangedSubview(card)

        rowsStack.axis = .vertical
        rowsStack.spacing = 8
        stack.addArrangedSubview(rowsStack)

        hostBanner.numberOfLines = 0
        hostBanner.font = SG.sans(13, .medium)
        hostBanner.adjustsFontForContentSizeCategory = true
        hostBanner.layer.cornerRadius = 10
        hostBanner.clipsToBounds = true
        hostBanner.isHidden = true
        stack.addArrangedSubview(hostBanner)

        primaryButton.backgroundColor = config.brandColor
        primaryButton.setTitleColor(.white, for: .normal)
        primaryButton.titleLabel?.font = SG.sans(15, .bold)
        primaryButton.titleLabel?.adjustsFontForContentSizeCategory = true
        // Two lines plus a scale floor — the narrow-button form CLAUDE.md sanctions —
        // over a fixed 48pt row, which mid-word-broke the step label at AX sizes.
        primaryButton.titleLabel?.numberOfLines = 2
        primaryButton.titleLabel?.lineBreakMode = .byWordWrapping
        primaryButton.titleLabel?.textAlignment = .center
        primaryButton.titleLabel?.adjustsFontSizeToFitWidth = true
        primaryButton.titleLabel?.minimumScaleFactor = 0.7
        primaryButton.layer.cornerRadius = 10
        primaryButton.addTarget(self, action: #selector(primaryTapped), for: .touchUpInside)
        primaryButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        stack.addArrangedSubview(primaryButton)
    }

    private func cardView() -> UIView {
        let v = UIView()
        v.backgroundColor = .systemBackground
        v.layer.cornerRadius = 12
        v.layer.borderWidth = 1
        v.layer.borderColor = UIColor.separator.withAlphaComponent(0.4).cgColor
        v.translatesAutoresizingMaskIntoConstraints = false
        return v
    }

    // MARK: - Flow (disposition-driven; identical across verticals)

    @objc private func primaryTapped() {
        SessionStateManager.shared.userDidInteract()
        guard flow == .idle, let step = currentStep else { return }
        withFreshDecision { [weak self] in self?.runStep(step) }
    }

    private func runStep(_ step: ScriptedStep) {
        nativeStepUpCompleted = false                     // fresh action attempt — no step-up yet
        let d = currentDecision()                         // session verdict (signals + location)
        let why = d.reasonCodes.joined(separator: " · ")
        let input = AppWorkflows.AppPlanInput(
            integration: config.integration, outcome: d.outcome, reasonCodes: d.reasonCodes)
        let plan = AppWorkflows.gateAppAction(input, step.key)
        AuditLogger.shared.log(event: .assistActionEvaluated, metadata: [
            "action": step.key, "outcome": d.outcome.rawValue,
            "disposition": plan?.disposition.rawValue ?? "?",
            "decisionId": d.decisionId ?? "none"])

        let notSetUp = d.reasonCodes.contains(AccessDecision.zoneRuleNotDeclared)
        if isUnanswered(d) || notSetUp {
            setGlass(step.key, d.outcome.rawValue, why, d.explanation)
            AuditLogger.shared.log(event: .assistActionBlocked, metadata: [
                "action": step.key, "outcome": d.outcome.rawValue, "reason": why])
            showBanner(notSetUp ? Self.notSetUpBanner : Self.unansweredBanner, kind: .blocked)
            primaryButton.isEnabled = true
            return
        }

        switch plan?.disposition {
        case .auto:
            setGlass(step.key, "auto", why,
                     "Non-sensitive action on a trusted session → runs automatically. The worker sees no gate.")
            AuditLogger.trace(.applied, outcome: d.outcome.rawValue, decisionId: d.decisionId, reasons: d.reasonCodes)
            AuditLogger.shared.log(event: .assistActionAuto, metadata: [
                "action": step.key, "decisionId": d.decisionId ?? "none"])
            addRow(step.label, state: .done)
            showBanner(step.hostDone, kind: .ok)
            advance()
        case .blocked:
            let verdict = d.outcome.rawValue // restrict / deny
            setGlass(step.key, verdict, why,
                     "Blocked — the action isn't available on this device in this context. The app shows its OWN message; SignalGrid never appears. Fail-closed: nothing fires.")
            AuditLogger.shared.log(event: .assistActionBlocked, metadata: [
                "action": step.key, "outcome": verdict])
            addRow(step.label, state: .blocked)
            showBanner(step.hostBlocked.isEmpty
                       ? "\(config.appName): not available on this device in this location."
                       : step.hostBlocked, kind: .blocked)
            advance()
        case .step_up:
            setGlass(step.key, "step_up", why,
                     "High-assurance action → HELD. SignalGrid does not release it; it asks the app to capture a real native gesture. It does not fire yet.")
            AuditLogger.shared.log(event: .assistStepUpRequested, metadata: [
                "action": step.key, "reason": why])
            addRow(step.label, state: .held)
            showBanner(step.hostHold, kind: .hold)
            flow = .awaitingStepUp
            primaryButton.isEnabled = false
            #if targetEnvironment(simulator)
            if DemoMode.assistAuto { return }
            #endif
            requestNativeStepUp(step)
        case .assist:
            // allow + sensitive, no step-up needed → straight to the app's own confirm.
            setGlass(step.key, "assist", "SENSITIVE · AWAITING_CONFIRMATION",
                     "Sensitive action prepared — but it requires an explicit \(confirmer) confirmation in the app. Not fired yet.")
            addRow(step.label, state: .held)
            flow = .awaitingConfirm
            primaryButton.isEnabled = false
            presentConfirm(step)
        default:
            primaryButton.isEnabled = true
        }
    }

    private func advance() {
        stepIndex += 1
        flow = .idle
        renderStep()
    }

    /// Trigger the device's OWN authenticator. Falls back to a clearly-labeled
    /// simulated authenticator when biometrics aren't available.
    private func requestNativeStepUp(_ step: ScriptedStep) {
        let context = LAContext()
        var authError: NSError?
        let reason = "Verify it's you before this action on a shared device."
        if context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authError) {
            context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { [weak self] ok, _ in
                DispatchQueue.main.async {
                    if ok { self?.stepUpSatisfied(step) } else { self?.stepUpDeclined(step) }
                }
            }
        } else {
            // Device-owner authentication is UNAVAILABLE (no passcode/biometrics
            // configured, or LA refused). What happens next differs by build:
            #if targetEnvironment(simulator)
            // Simulator demo: the simulator has no real authenticator, so a clearly
            // labeled simulated one keeps the demo walkable. Simulator-only by
            // compilation — this alert can never appear on hardware.
            let sheet = UIAlertController(
                title: "Confirm it's you",
                message: "Demo · simulated authenticator\n\n\(config.appName) needs to verify this action on a shared device. No real biometric is used.",
                preferredStyle: .alert)
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.stepUpDeclined(step) })
            sheet.addAction(UIAlertAction(title: "Simulate Face ID", style: .default) { [weak self] _ in self?.stepUpSatisfied(step) })
            present(sheet, animated: true)
            #else
            // Physical device (review finding): a freely tappable simulated gesture
            // here would release gated actions with NO identity check the moment a
            // device lacks a passcode. Fail closed: the step-up is treated as failed,
            // the action stays held, and the holder is told why.
            AuditLogger.shared.log(event: .assistStepUpFailed,
                                   metadata: ["action": step.key, "reason": "device_owner_authentication_unavailable"])
            let sheet = UIAlertController(
                title: "Authentication unavailable",
                message: "This device has no passcode or biometric configured, so identity cannot be verified. The action stays held — set a device passcode and try again.",
                preferredStyle: .alert)
            sheet.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.stepUpDeclined(step) })
            present(sheet, animated: true)
            #endif
        }
    }

    /// Step-up satisfied → the action is NOT placed yet if it is sensitive; it stays
    /// ASSIST until an explicit confirmation (mirrors completeAppStepUp).
    private func stepUpSatisfied(_ step: ScriptedStep) {
        withFreshDecision { [weak self] in self?.releaseAfterStepUp(step) }
    }

    private func releaseAfterStepUp(_ step: ScriptedStep) {
        let d = currentDecision()
        var input = AppWorkflows.AppPlanInput(
            integration: config.integration, outcome: d.outcome, reasonCodes: d.reasonCodes)
        let plan = AppWorkflows.completeAppStepUp(input)
        let action = plan.actions.first { $0.key == step.key }
        // A REAL device-owner authentication completed (LAContext, or the labeled
        // simulated authenticator in the demo). This is the only place the flag is
        // set true, so a later confirmation can trust it as genuine step-up proof.
        nativeStepUpCompleted = true
        AuditLogger.shared.log(event: .assistStepUpSatisfied, metadata: ["action": step.key])

        if action?.disposition == .assist {
            setGlass(step.key, "assist", "STEP_UP_SATISFIED · AWAITING_CONFIRMATION",
                     "Step-up satisfied — but a critical action still requires an explicit confirmation in the app. SignalGrid holds it as ASSIST; the biometric alone does not fire it.")
            showBanner("Identity confirmed. Now confirm to proceed.", kind: .hold)
            AuditLogger.shared.log(event: .assistActionAwaitingConfirmation, metadata: ["action": step.key])
            flow = .awaitingConfirm
            presentConfirm(step)
        } else if action?.disposition == .applied || action?.disposition == .auto {
            // Gated-but-not-sensitive → released after the step-up.
            input.stepUpSatisfied = true
            setGlass(step.key, "applied", "RELEASED_AFTER_STEP_UP",
                     "Step-up satisfied and the action is not sensitive → released. One gate cleared.")
            markHeldRowDone()
            showBanner(step.hostDone, kind: .ok)
            AuditLogger.trace(.applied, outcome: d.outcome.rawValue, decisionId: d.decisionId, reasons: d.reasonCodes)
            AuditLogger.shared.log(event: .assistActionApplied, metadata: [
                "action": step.key, "decisionId": d.decisionId ?? "none"])
            advance()
        } else {
            // Posture tightened to restrict/deny while the identity prompt was open,
            // so the freshly re-evaluated disposition is `blocked` (or still
            // `step_up`). Fail-closed: a satisfied step-up can NEVER release a
            // now-blocked action — it is not applied.
            setGlass(step.key, action?.disposition.rawValue ?? "blocked", "BLOCKED_AFTER_REEVALUATION",
                     "Access changed while verifying identity — posture degraded past step-up, so the action is blocked. Fail-closed: the gesture releases nothing.")
            AuditLogger.shared.log(event: .assistActionBlocked, metadata: ["action": step.key, "reason": "posture_tightened_after_step_up"])
            showBanner(isUnanswered(d) ? Self.unansweredBanner : "Blocked — access changed. The action does not fire.", kind: .hold)
            flow = .idle
            primaryButton.isEnabled = true
        }
    }

    private func stepUpDeclined(_ step: ScriptedStep) {
        setGlass(step.key, "step_up", "STEP_UP_NOT_SATISFIED",
                 "The worker declined the check, so the held action never fires. Fail-closed: no gesture, no release.")
        AuditLogger.shared.log(event: .assistStepUpFailed, metadata: ["action": step.key])
        showBanner("Cancelled. The action stays held — nothing fired.", kind: .hold)
        flow = .idle
        primaryButton.isEnabled = true
    }

    private func presentConfirm(_ step: ScriptedStep) {
        let confirm = UIAlertController(
            title: step.confirmTitle.isEmpty ? "Verify \(step.label)" : step.confirmTitle,
            message: "\(config.subjectTitle)\nThis is the app's own confirmation, not a SignalGrid screen.",
            preferredStyle: .alert)
        confirm.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.confirmDeclined(step) })
        confirm.addAction(UIAlertAction(title: "Confirm", style: .default) { [weak self] _ in self?.confirmAction(step) })
        present(confirm, animated: true)
    }

    private func confirmAction(_ step: ScriptedStep) {
        withFreshDecision { [weak self] in self?.applyConfirmed(step) }
    }

    private func applyConfirmed(_ step: ScriptedStep) {
        let d = currentDecision()
        var input = AppWorkflows.AppPlanInput(
            integration: config.integration, outcome: d.outcome, reasonCodes: d.reasonCodes)
        // Step-up is satisfied ONLY if a real native authentication actually ran —
        // never inferred from the current outcome. Otherwise a posture escalation
        // (allow → step_up) that lands while this confirm dialog is open would be
        // mistaken for a successful step-up and release the action with no
        // authentication at all.
        input.stepUpSatisfied = nativeStepUpCompleted
        let plan = AppWorkflows.confirmAppActions(input, [step.key])
        let action = plan.actions.first { $0.key == step.key }
        AuditLogger.shared.log(event: .assistActionConfirmed, metadata: ["action": step.key])

        // Escalation at confirm time: the action now REQUIRES a step-up that hasn't
        // happened. Launch the real native step-up rather than applying or dead-ending
        // — the confirmation resumes via stepUpSatisfied → presentConfirm once a
        // genuine gesture completes.
        if action?.disposition == .step_up && !nativeStepUpCompleted {
            setGlass(step.key, "step_up", "STEP_UP_REQUIRED_AT_CONFIRM",
                     "Access tightened to require identity verification before this action. Launching a native step-up; nothing fires until it completes.")
            AuditLogger.shared.log(event: .assistStepUpRequested, metadata: ["action": step.key, "reason": "escalated_at_confirm"])
            flow = .awaitingStepUp
            requestNativeStepUp(step)
            return
        }

        // Fail-closed on a hard tighten (restrict/deny → blocked): a confirmation does
        // NOT release a now-blocked action.
        guard action?.disposition == .applied || action?.disposition == .auto else {
            setGlass(step.key, action?.disposition.rawValue ?? "blocked", "BLOCKED_AFTER_REEVALUATION",
                     "Access changed before confirmation — posture degraded, so the action is blocked. Fail-closed: the confirmation releases nothing.")
            AuditLogger.shared.log(event: .assistActionBlocked, metadata: ["action": step.key, "reason": "posture_tightened_after_confirm"])
            showBanner(isUnanswered(d) ? Self.unansweredBanner : "Blocked — access changed. The action does not fire.", kind: .hold)
            flow = .idle
            primaryButton.isEnabled = true
            return
        }
        AuditLogger.trace(.applied, outcome: d.outcome.rawValue, decisionId: d.decisionId, reasons: d.reasonCodes)
        AuditLogger.shared.log(event: .assistActionApplied, metadata: [
                "action": step.key, "decisionId": d.decisionId ?? "none"])
        let gatesCleared = nativeStepUpCompleted
            ? "Two gates cleared: a native step-up AND an explicit confirmation."
            : "One gate cleared: an explicit confirmation."
        setGlass(step.key, action?.disposition.rawValue ?? "applied",
                 "CONFIRMED_BY_\(confirmer.uppercased().replacingOccurrences(of: " ", with: "_"))",
                 "The \(confirmer) confirmed in the app's own dialog → the held action is applied. \(gatesCleared)")
        markHeldRowDone()
        showBanner(step.hostDone, kind: .ok)
        advance()
    }

    private func confirmDeclined(_ step: ScriptedStep) {
        setGlass(step.key, "assist", "CONFIRMATION_DECLINED",
                 "No explicit confirmation means the action does not fire — even with a satisfied step-up. Fail-closed.")
        AuditLogger.shared.log(event: .assistActionBlocked, metadata: ["action": step.key, "reason": "confirmation_declined"])
        showBanner("Confirmation cancelled. Nothing fired.", kind: .hold)
        flow = .idle
        primaryButton.isEnabled = true
    }

    // MARK: - Rendering

    private func renderStep() {
        if currentStep == nil {
            flow = .finished
            primaryButton.setTitle("All done ✓", for: .normal)
            primaryButton.isEnabled = false
            primaryButton.backgroundColor = .systemGray3
            return
        }
        primaryButton.isEnabled = true
        primaryButton.setTitle(currentStep?.label, for: .normal)
    }

    private enum RowState { case done, held, blocked }

    private func addRow(_ label: String, state: RowState) {
        let row = UIView()
        row.tag = state == .held ? 99 : 0
        row.backgroundColor = .systemBackground
        row.layer.cornerRadius = 10
        row.layer.borderWidth = 1
        row.layer.borderColor = UIColor.separator.withAlphaComponent(0.4).cgColor
        row.translatesAutoresizingMaskIntoConstraints = false
        // A FLOOR, not a fixed height: the two labels below scale, and a 40pt row
        // truncated them, then overlapped them, at accessibility text sizes.
        row.heightAnchor.constraint(greaterThanOrEqualToConstant: 40).isActive = true

        let lbl = UILabel()
        lbl.text = label
        lbl.font = SG.sans(13, .semibold)
        lbl.adjustsFontForContentSizeCategory = true
        lbl.numberOfLines = 0
        lbl.translatesAutoresizingMaskIntoConstraints = false

        let status = UILabel()
        status.tag = 1
        status.font = SG.sans(11, .heavy)
        status.adjustsFontForContentSizeCategory = true
        status.numberOfLines = 0
        status.translatesAutoresizingMaskIntoConstraints = false
        // DONE / HELD / BLOCKED is the verdict; it never yields to the step label.
        status.setContentCompressionResistancePriority(.required, for: .horizontal)
        lbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        switch state {
        case .done:    status.text = "DONE";    status.textColor = .systemGreen
        case .held:    status.text = "HELD";    status.textColor = .systemOrange
        case .blocked: status.text = "BLOCKED"; status.textColor = .systemRed
        }

        row.addSubview(lbl); row.addSubview(status)
        NSLayoutConstraint.activate([
            lbl.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 12),
            lbl.centerYAnchor.constraint(equalTo: row.centerYAnchor),
            lbl.topAnchor.constraint(greaterThanOrEqualTo: row.topAnchor, constant: 8),
            lbl.bottomAnchor.constraint(lessThanOrEqualTo: row.bottomAnchor, constant: -8),
            lbl.trailingAnchor.constraint(lessThanOrEqualTo: status.leadingAnchor, constant: -8),
            status.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -12),
            status.centerYAnchor.constraint(equalTo: row.centerYAnchor),
            status.topAnchor.constraint(greaterThanOrEqualTo: row.topAnchor, constant: 8),
            status.bottomAnchor.constraint(lessThanOrEqualTo: row.bottomAnchor, constant: -8),
        ])
        rowsStack.addArrangedSubview(row)
    }

    private func markHeldRowDone() {
        guard let row = rowsStack.arrangedSubviews.first(where: { $0.tag == 99 }) else { return }
        row.tag = 0
        if let status = row.viewWithTag(1) as? UILabel {
            status.text = "DONE"; status.textColor = .systemGreen
        }
    }

    private enum BannerKind { case ok, hold, blocked }

    private func showBanner(_ text: String, kind: BannerKind) {
        hostBanner.isHidden = text.isEmpty
        hostBanner.text = text
        switch kind {
        case .ok:
            hostBanner.backgroundColor = UIColor.systemGreen.withAlphaComponent(0.12)
            hostBanner.textColor = UIColor(red: 0.086, green: 0.396, blue: 0.204, alpha: 1)
        case .hold:
            hostBanner.backgroundColor = UIColor.systemOrange.withAlphaComponent(0.14)
            hostBanner.textColor = UIColor(red: 0.6, green: 0.204, blue: 0.07, alpha: 1)
        case .blocked:
            hostBanner.backgroundColor = UIColor.systemRed.withAlphaComponent(0.12)
            hostBanner.textColor = UIColor(red: 0.6, green: 0.15, blue: 0.15, alpha: 1)
        }
    }

    // MARK: - Behind the glass (operator-only)

    private func buildGlassPanel() {
        glassPanel.backgroundColor = SG.card
        glassPanel.layer.cornerRadius = 14
        glassPanel.translatesAutoresizingMaskIntoConstraints = false
        glassPanel.isHidden = true
        view.addSubview(glassPanel)

        let heading = UILabel()
        heading.text = "BEHIND THE GLASS · operator view · the worker never sees this"
        heading.font = SG.mono(9, .semibold)
        heading.adjustsFontForContentSizeCategory = true
        heading.textColor = SG.accent
        heading.numberOfLines = 0

        glassAction.font = SG.mono(12, .medium)
        glassAction.adjustsFontForContentSizeCategory = true
        glassAction.textColor = .white
        glassVerdict.font = SG.mono(15, .bold)
        glassVerdict.adjustsFontForContentSizeCategory = true
        glassBody.font = SG.sans(12)
        glassBody.adjustsFontForContentSizeCategory = true
        glassBody.textColor = SG.mutedFg
        glassBody.numberOfLines = 0
        glassWhy.font = SG.mono(10, .regular)
        glassWhy.adjustsFontForContentSizeCategory = true
        glassWhy.textColor = SG.mutedFg.withAlphaComponent(0.7)
        glassWhy.numberOfLines = 0

        let s = UIStackView(arrangedSubviews: [heading, glassAction, glassVerdict, glassBody, glassWhy])
        s.axis = .vertical
        s.spacing = 7
        s.translatesAutoresizingMaskIntoConstraints = false
        glassPanel.addSubview(s)
        NSLayoutConstraint.activate([
            glassPanel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            glassPanel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            glassPanel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
            s.topAnchor.constraint(equalTo: glassPanel.topAnchor, constant: 14),
            s.leadingAnchor.constraint(equalTo: glassPanel.leadingAnchor, constant: 14),
            s.trailingAnchor.constraint(equalTo: glassPanel.trailingAnchor, constant: -14),
            s.bottomAnchor.constraint(equalTo: glassPanel.bottomAnchor, constant: -14),
        ])
    }

    #if targetEnvironment(simulator)
    @objc private func toggleGlass() {
        glassVisible.toggle()
        glassPanel.isHidden = !glassVisible
    }
    #endif

    private func setGlass(_ action: String, _ verdict: String, _ why: String, _ body: String) {
        glassAction.text = "action · \(action)"
        glassVerdict.text = verdict.uppercased()
        glassVerdict.textColor = verdictColor(verdict)
        glassBody.text = body
        glassWhy.text = "reason · \(why)\nsource · \(decisionSource.rawValue)\ndecision · \(answers.decision?.decisionId ?? "none")"
    }

    /// Which decision service actually produced the session verdict — reported by the
    /// resolved `DecisionResult`. A refusal without a server says on-device: no server made it.
    private var decisionSource: DecisionSource {
        answers.decision?.source ?? .onDevice
    }

    private func verdictColor(_ v: String) -> UIColor { SG.decisionColor(v) }

    // MARK: - Auto-walk (simulator screenshot driver)

    #if targetEnvironment(simulator)
    private func startAutoDemoIfNeeded() {
        guard DemoMode.assistAuto else { return }
        glassVisible = true
        glassPanel.isHidden = false
        scheduleAutoTick(after: 1.2)
    }

    private func scheduleAutoTick(after: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + after) { [weak self] in self?.autoTick() }
    }

    private func autoTick() {
        switch flow {
        case .idle:
            guard currentStep != nil else { return }
            primaryTapped()
            scheduleAutoTick(after: 2.4)
        case .awaitingStepUp:
            guard let step = currentStep else { return }
            stepUpSatisfied(step)
            scheduleAutoTick(after: 2.4)
        case .awaitingConfirm:
            guard let step = currentStep else { return }
            if DemoMode.assistDecline {
                // Fail-closed demo: decline the confirmation → nothing fires.
                dismiss(animated: false) { [weak self] in self?.confirmDeclined(step) }
                return // stop the walk on the declined state
            }
            dismiss(animated: false) { [weak self] in self?.confirmAction(step) }
            scheduleAutoTick(after: 2.4)
        case .finished:
            return
        }
    }
    #else
    private func startAutoDemoIfNeeded() {}
    #endif

    // MARK: - Close

    @objc private func close() {
        SessionStateManager.shared.userDidInteract()
        answers.close()
        evalGeneration += 1                               // an answer on its way is superseded
        posturePollTimer?.invalidate()
        dismiss(animated: true)
    }
}

// MARK: - Vertical configs (same gate, different app / subject / confirmer)

extension HostAppViewController {

    static func forLocation(_ location: String) -> HostAppConfig {
        switch location {
        case "warehouse": return warehouse()
        case "government", "gov", "public_sector": return government()
        case "industrial": return industrial()
        case "global_fleet", "fleet", "logistics": return globalFleet()
        case "retail": return retail()
        case "data_center", "datacenter", "noc": return dataCenter()
        default: return clinical()
        }
    }

    /// Healthcare — a generic clinical chart (mirrors embedded-host-app-demo.html).
    static func clinical() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.emrChart,
            appName: "Wardlink Chart",
            appInitial: "W",
            brandColor: UIColor(red: 0.043, green: 0.388, blue: 0.808, alpha: 1), // #0B63CE
            whoLabel: "RN · Shared device",
            subjectTitle: "Rivera, A.",
            subjectMeta: "Room 4B · MRN 00-DEMO · synthetic record",
            // Verdicts come from the LIVE session context (posture + zone + injection),
            // not per-step signals; each action's disposition follows its risk tier.
            steps: [
                ScriptedStep(key: "chart.open", label: "Open chart", hostDone: "Chart opened."),
                ScriptedStep(key: "results.view", label: "View lab results", hostDone: "Results shown."),
                ScriptedStep(key: "order.place", label: "Place controlled med order",
                             hostHold: "One quick check to confirm it's you on this shared device.",
                             hostDone: "Controlled med order placed.",
                             confirmTitle: "Verify controlled medication order"),
            ])
    }

    /// Warehouse — a generic handheld execution app. Shows the SAME gate with a
    /// different confirmer (supervisor) plus a restrict→BLOCKED branch.
    static func warehouse() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.wms,
            appName: "StockPilot WES",
            appInitial: "S",
            brandColor: UIColor(red: 0.761, green: 0.255, blue: 0.047, alpha: 1), // #C2410C
            whoLabel: "Picker · Shared handheld",
            subjectTitle: "Order SO-4471 · Aisle 12",
            subjectMeta: "Tote T-88 · synthetic order",
            steps: [
                ScriptedStep(key: "task.accept", label: "Accept pick task", hostDone: "Task accepted."),
                ScriptedStep(key: "pick.confirm", label: "Confirm pick", hostDone: "Pick confirmed."),
                ScriptedStep(key: "inventory.adjust", label: "Adjust inventory",
                             hostBlocked: "Inventory adjust isn't available on this device right now."),
                ScriptedStep(key: "highvalue.release", label: "Release high-value pick",
                             hostHold: "Quick check to confirm it's you before releasing a high-value pick.",
                             hostDone: "High-value pick released.",
                             confirmTitle: "Verify high-value pick release"),
            ])
    }

    /// Government / public sector — a benefits/case-management app. Same gate; the
    /// confirmer is the authorizing officer; eligibility/payment are sensitive.
    static func government() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.caseManagement,
            appName: "StateCase",
            appInitial: "G",
            brandColor: UIColor(red: 0.101, green: 0.357, blue: 0.290, alpha: 1), // gov green #1A5B4A
            whoLabel: "Case officer · Shared workstation",
            subjectTitle: "Case #NW-2207 · Rivera, A.",
            subjectMeta: "Program: benefits · synthetic record",
            steps: [
                ScriptedStep(key: "case.open", label: "Open case", hostDone: "Case opened."),
                ScriptedStep(key: "record.view", label: "View eligibility record", hostDone: "Record shown."),
                ScriptedStep(key: "eligibility.adjudicate", label: "Adjudicate eligibility",
                             hostHold: "Confirm it's you before adjudicating eligibility on this shared device.",
                             hostDone: "Eligibility adjudicated.",
                             confirmTitle: "Verify eligibility adjudication"),
                ScriptedStep(key: "payment.release", label: "Release benefit payment",
                             hostHold: "Confirm before releasing a benefit payment.",
                             hostDone: "Benefit payment released.",
                             confirmTitle: "Verify benefit payment release"),
            ])
    }

    /// Industrial — a line-operations / SCADA-HMI app.
    static func industrial() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.mesScada,
            appName: "LineOps HMI", appInitial: "L",
            brandColor: UIColor(red: 0.902, green: 0.490, blue: 0.133, alpha: 1), // amber
            whoLabel: "Operator · Shared HMI",
            subjectTitle: "Line 3 · Extruder A",
            subjectMeta: "Shift B · synthetic telemetry",
            steps: [
                ScriptedStep(key: "line.status", label: "View line status", hostDone: "Line status shown."),
                ScriptedStep(key: "event.ack", label: "Acknowledge event", hostDone: "Event acknowledged."),
                ScriptedStep(key: "setpoint.change", label: "Change a setpoint",
                             hostHold: "Confirm it's you before changing a setpoint on this shared HMI.",
                             hostDone: "Setpoint changed.",
                             confirmTitle: "Verify setpoint change"),
            ])
    }

    /// Global fleet — a transportation-management / dispatch app.
    static func globalFleet() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.tmsDispatch,
            appName: "DispatchPro", appInitial: "D",
            brandColor: UIColor(red: 0.149, green: 0.388, blue: 0.714, alpha: 1), // blue
            whoLabel: "Driver · Shared cab tablet",
            subjectTitle: "Load LD-8842 · Dallas → Denver",
            subjectMeta: "Manifest MF-77 · synthetic load",
            steps: [
                ScriptedStep(key: "manifest.view", label: "View manifest", hostDone: "Manifest shown."),
                ScriptedStep(key: "load.accept", label: "Accept load", hostDone: "Load accepted."),
                ScriptedStep(key: "crossregion.checkout", label: "Cross-region checkout",
                             hostHold: "Confirm before a cross-region checkout.",
                             hostDone: "Cross-region checkout complete.",
                             confirmTitle: "Verify cross-region checkout"),
            ])
    }

    /// Retail — a point-of-sale app.
    static func retail() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.pos,
            appName: "RegisterOne", appInitial: "R",
            brandColor: UIColor(red: 0.612, green: 0.153, blue: 0.361, alpha: 1), // magenta
            whoLabel: "Associate · Shared register",
            subjectTitle: "Register 4 · Store 118",
            subjectMeta: "Txn 0042 · synthetic sale",
            steps: [
                ScriptedStep(key: "price.lookup", label: "Look up a price", hostDone: "Price shown."),
                ScriptedStep(key: "sale.ring", label: "Ring a sale", hostDone: "Sale rung."),
                ScriptedStep(key: "refund.void", label: "Manager void / refund",
                             hostHold: "Confirm it's you before a manager void / refund.",
                             hostDone: "Void / refund applied.",
                             confirmTitle: "Verify manager void / refund"),
            ])
    }

    /// Data center — a DCIM / change-management app.
    static func dataCenter() -> HostAppConfig {
        HostAppConfig(
            integration: AppWorkflows.dcimChange,
            appName: "GridDCIM", appInitial: "N",
            brandColor: UIColor(red: 0.200, green: 0.549, blue: 0.549, alpha: 1), // teal
            whoLabel: "NOC engineer · Shared console",
            subjectTitle: "Change CR-3391 · Row 12",
            subjectMeta: "DC-East · synthetic change",
            steps: [
                ScriptedStep(key: "topology.view", label: "View topology", hostDone: "Topology shown."),
                ScriptedStep(key: "change.open", label: "Open change record", hostDone: "Change opened."),
                ScriptedStep(key: "change.execute", label: "Execute a change",
                             hostHold: "Confirm it's you before executing a change.",
                             hostDone: "Change executed.",
                             confirmTitle: "Verify change execution"),
            ])
    }
}
