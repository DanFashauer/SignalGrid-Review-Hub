import Foundation

/// Abstraction over "where does the Assist verdict come from".
///
/// Two implementations:
///  • `LocalDecisionService` — the on-device `DecisionEngine` port (deterministic, no
///    backend). It decides only in the simulator demo; elsewhere it can only tighten
///    the control plane's answer.
///  • `RemoteDecisionService` — the Assist wire of the SignalGrid control plane,
///    `POST /api/v1/authorize` (artifacts/api-server, DR-023), read by `AssistWire`,
///    the client the shared conformance vectors bind.
///
/// The host app resolves a service and treats the result identically; only the
/// `source` and the `decisionId` differ. A control plane that does not answer, or none
/// at all, is a refusal, never a reason to ask the device instead.
protocol DecisionService {
    func evaluate(_ request: AppDecisionRequest) async throws -> DecisionResult
}

/// A request carries BOTH the on-device signal context (used by the local engine)
/// and the tenant refs (used by the control plane), so either service can answer it.
struct AppDecisionRequest {
    /// The decision-core workflow of the host app (`AppIntegration.workflowKey`).
    let workflowKey: String
    let identityRef: String
    let deviceRef: String
    var localSignals: [DecisionEngine.Signal]
    /// Whether `deviceRef` was given to this phone from outside (`DeviceName`), so that the
    /// server's record can be about this phone at all.
    var deviceNamedFromOutside = false
}

enum DecisionSource: String {
    case onDevice = "on-device"
    case controlPlane = "control-plane"
}

struct DecisionResult {
    let outcome: AppWorkflows.DecisionOutcome
    let reasonCodes: [String]
    let explanation: String
    let source: DecisionSource
    /// The control plane's identifier for this decision: the same one its console and
    /// audit log show. nil when no server decided.
    var decisionId: String? = nil
    /// See `AssistDecision.restsOnLiveRead`.
    var restsOnLiveRead = false
}

enum DecisionServiceError: Error, Equatable {
    case invalidResponse
    /// An answer that is not a decision anybody recorded; carries what was wrong with it.
    case unreadable(String)
    /// A control plane is configured, but there is no credential to ask it with.
    case missingCredential
    /// No control plane is configured at all.
    case notConfigured
}

/// On-device: the deterministic engine port. Always available.
struct LocalDecisionService: DecisionService {
    func evaluate(_ request: AppDecisionRequest) async throws -> DecisionResult {
        // DR-066: the engine never answers alone; an undock nobody claims loses its allow.
        let r = CustodyAllow.guardCustody(request.localSignals, DecisionEngine.evaluate(request.localSignals))
        return DecisionResult(outcome: r.outcome, reasonCodes: r.reasonCodes,
                              explanation: r.explanation, source: .onDevice)
    }
}

/// Control plane: asks `POST /api/v1/authorize`. Anything that is not a recorded decision throws.
struct RemoteDecisionService: DecisionService {
    let baseURL: URL
    let bearerToken: String
    let session: URLSession

    init(baseURL: URL, bearerToken: String, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.bearerToken = bearerToken
        self.session = session
    }

    /// A worker is waiting in front of the screen; a server that has not answered by
    /// then has not answered.
    static let timeoutSeconds: TimeInterval = 10

    func evaluate(_ request: AppDecisionRequest) async throws -> DecisionResult {
        // The Express app mounts /v1 under /api: without the prefix every call is a 404.
        var req = URLRequest(url: baseURL.appendingPathComponent("api/v1/authorize"),
                             cachePolicy: .reloadIgnoringLocalCacheData,
                             timeoutInterval: Self.timeoutSeconds)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "identityRef": request.identityRef,
            "deviceRef": request.deviceRef,
            "workflowKey": request.workflowKey,
        ])

        DecisionTrace.write(DecisionTrace.asking(.authorize))
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw DecisionServiceError.invalidResponse }

        let answer = AssistWire.parse(status: http.statusCode, body: String(data: data, encoding: .utf8))
        // `AssistWire` answers DENY for a status or a body it cannot use. Without an id
        // nobody recorded that deny: it is "no answer", not a decision.
        guard let id = answer.decisionId else { throw DecisionServiceError.unreadable(answer.explanation()) }
        return DecisionResult(outcome: Self.outcome(answer.assist), reasonCodes: answer.reasons,
                              explanation: answer.explanation(), source: .controlPlane, decisionId: id,
                              restsOnLiveRead: answer.restsOnLiveRead)
    }

    /// The two vocabularies are the same four words; a switch, so that a fifth one
    /// does not compile until somebody has decided what it means here.
    private static func outcome(_ assist: Assist) -> AppWorkflows.DecisionOutcome {
        switch assist {
        case .allow: return .allow
        case .step_up: return .step_up
        case .restrict: return .restrict
        case .deny: return .deny
        }
    }
}

/// A control plane that exists and cannot be asked: every evaluation throws its reason,
/// so the shell refuses. Never the on-device engine in its place.
struct UnavailableDecisionService: DecisionService {
    let error: Error
    func evaluate(_ request: AppDecisionRequest) async throws -> DecisionResult { throw error }
}

/// The one line per decision that the unified log carries (os_log, subsystem
/// com.enterprise.shell), so that an operator — and scripts/mac/ios-decision-walk.mjs —
/// can hold the number the app acted on against the server's. It names no person, no
/// device and no session.
enum DecisionTrace {
    enum Scope: String { case sessionStart = "session_start", hostApp = "host_app", applied }

    enum Route: String { case signIn = "sign_in", authorize }

    /// Where a line goes. The app sets it to its log at launch; this file stays free of it.
    static var write: (String) -> Void = { _ in }

    /// Written right before a request leaves. A refused connection leaves no trace anywhere
    /// else, and a refusal without this line in front of it was never asked for.
    static func asking(_ route: Route) -> String { "assist_request route=\(route.rawValue)" }

    /// `noZoneRule`: the company declared that no zone rule applies to this device; the line
    /// says so, because the answer then stands without a word about the place.
    static func line(_ scope: Scope, outcome: String, decisionId: String?, reasons: [String], noZoneRule: Bool = false) -> String {
        "assist_decision scope=\(scope.rawValue) outcome=\(token(outcome)) decision=\(decisionId.map(token) ?? "none")"
            + " reasons=\(reasons.isEmpty ? "none" : reasons.map(token).joined(separator: "|"))"
            + (noZoneRule ? " zone=none" : "")
    }

    /// A value comes from the network: it stays one word, so it cannot forge a field.
    private static func token(_ raw: String) -> String {
        String(raw.prefix(64).map { $0.isASCII && ($0.isLetter || $0.isNumber || "_-.:".contains($0)) ? $0 : "?" })
    }
}

/// How long one answer may be acted on. The host app asks again before an action when
/// the answer is older, so an `allow` from the start of a shift does not carry it.
enum AnswerAge {
    static let maxSeconds: Double = 60

    /// `answeredAt` and `now` are seconds of one monotonic clock that keeps running while
    /// the device sleeps, never the wall clock: that can be set by whoever holds the
    /// device. No time, or a time from the future, is too old.
    static func tooOld(answeredAt: Double?, now: Double) -> Bool {
        guard let answeredAt = answeredAt else { return true }
        let age = now - answeredAt
        return !(age >= 0 && age <= maxSeconds)
    }
}

/// The device and the session as ONE read saw them. What is asked and what the answer is
/// later compared with both come from the same value: with two reads, a session that ends
/// between them is asked about as good and noted as ended, and the answer then passes.
struct LiveState {
    let screenCaptured: Bool
    let stale: Bool
    let lockedOut: Bool
    let sessionId: String?
    let userId: String?
    /// The company's settings. The management system can change them while the screen is open.
    let zoneRule: ZoneRule
    let device: DeviceName
    let server: URL?

    /// Everything an answer depends on and that can change while the screen is open. Texts from
    /// outside stand in quotes, so that no value can look like two others.
    var text: String {
        "\(screenCaptured)|\(stale)|\(lockedOut)|\(sessionId ?? "none")|\(zoneRule)"
            + "|\(String(reflecting: device.ref))|\(device.givenFromOutside)|\(server?.absoluteString ?? "none")"
    }
}

/// The last answer, its age, and the one action that may wait for the next one. The host
/// app reads its decision only from here, so no action runs on an answer nobody checked
/// the age of. Not thread-safe: the main thread owns it.
final class AnswerGate {
    /// When a question went out, and the state of the device and session it was asked with.
    struct Question { let at: Double; let state: String }

    private let now: () -> Double
    private let state: () -> String
    private var question: Question?
    private var asking = false
    private var closed = false
    private var waiting: (() -> Void)?
    private(set) var decision: DecisionResult?

    /// `now`: seconds of the clock `AnswerAge` describes. `state`: everything an answer
    /// depends on, as one text; an answer counts only while it still reads the same.
    init(now: @escaping () -> Double, state: @escaping () -> String) {
        self.now = now
        self.state = state
    }

    /// The device or session is no longer as it was at the newest question.
    var stateChanged: Bool { question.map { $0.state != state() } ?? true }

    /// What became of an action: it ran, it waits for the answer on its way, or it waits
    /// and the caller has to ask.
    enum Run { case ran, waits, mustAsk }

    /// A question goes out now; returns it for `publish`. Something changed or the answer
    /// is old, so nothing runs on the stored one any more until the newest is here. `asked` is
    /// the state the question was built from; the gate does not read it again.
    func ask(about asked: String) -> Question {
        asking = true
        let new = Question(at: now(), state: asked)
        question = new
        return new
    }

    /// Store the answer to `asked` and return what is stored. `nil`: the state changed on
    /// the way, so this answers for a device that is no longer there. Nothing is stored,
    /// the action keeps waiting, and the caller has to ask again.
    ///
    /// The age counts from the question. A request timeout does not bound that age: it counts silence, not time, and it stands
    /// still while iOS suspends the app. An answer that comes too late is a refusal.
    func publish(_ result: DecisionResult, to asked: Question) -> DecisionResult? {
        guard asked.state == state() else { return nil }
        let late = AnswerAge.tooOld(answeredAt: asked.at, now: now())
        let kept = late ? DecisionServiceProvider.unanswered("it came after its \(Int(AnswerAge.maxSeconds)) seconds") : result
        decision = kept
        asking = false
        question = asked
        return kept
    }

    /// Run `action` on an answer that is still good. An old one, one for another state, or
    /// none is asked for again first, and one on its way is waited for. What comes back, a refusal too, is
    /// what `action` reads. A second action meanwhile is dropped.
    func run(_ action: @escaping () -> Void) -> Run {
        guard !closed else { return .waits }
        let unanswered = decision?.reasonCodes.contains(DecisionServiceProvider.unansweredReason) ?? true
        let changed = stateChanged
        guard asking || changed || unanswered || AnswerAge.tooOld(answeredAt: question?.at, now: now()) else { action(); return .ran }
        let first = waiting == nil
        if first { waiting = action }
        // A question on its way about another state will not be answered usefully: ask now.
        return (asking ? changed : first) ? .mustAsk : .waits
    }

    /// The worker left the screen: the action that waits is dropped, and nothing runs here
    /// any more. An answer that still comes in releases nothing.
    func close() {
        closed = true
        waiting = nil
    }

    /// The action that waited for the answer just published, once.
    func takeWaiting() -> (() -> Void)? {
        defer { waiting = nil }
        return waiting
    }
}

/// Resolves the active service. Only a control plane that can be asked decides: with none
/// configured, or one without a credential, the answer is a refusal, because the device
/// must not decide for a tenant nobody asked. `demo` is the simulator demo, where the
/// on-device engine stands in for the control plane.
enum DecisionServiceProvider {
    /// The reason code of every refusal that comes from an unanswered control plane.
    static let unansweredReason = "REMOTE_UNAVAILABLE_DENY"

    static func resolve(backendURL: URL?, bearerToken: String?, demo: Bool = false) -> DecisionService {
        guard let url = backendURL else {
            return demo ? LocalDecisionService() : UnavailableDecisionService(error: DecisionServiceError.notConfigured)
        }
        guard let token = bearerToken, !token.isEmpty else {
            return UnavailableDecisionService(error: DecisionServiceError.missingCredential)
        }
        return RemoteDecisionService(baseURL: url, bearerToken: token)
    }

    /// Severity rank on the gate ladder, for the local-risk clamp below.
    private static func rank(_ o: AppWorkflows.DecisionOutcome) -> Int {
        switch o {
        case .allow: return 0
        case .step_up: return 1
        case .restrict: return 2
        case .deny: return 3
        }
    }

    /// The local risk check for a server's answer. The phone cannot read its own management or
    /// compliance state; on its own that costs one extra step. The server's reading stands in
    /// for it only when ALL of this is true: the server recorded a decision, it says that the
    /// decision rests on a live read, and this phone's name came from outside, so the record
    /// can be about this phone. Only that one gap is filled: everything the phone does see
    /// (screen recording, an old session, a lockout, no session) still tightens as before.
    private static func signals(for remote: DecisionResult, _ request: AppDecisionRequest) -> [DecisionEngine.Signal] {
        guard remote.source == .controlPlane, remote.decisionId != nil, remote.restsOnLiveRead,
              request.deviceNamedFromOutside else { return request.localSignals }
        return request.localSignals + [.postureObserved]
    }

    /// Ask the service. When it does not answer, REFUSE and say why: the tenant's
    /// authority approved nothing, and no local signal and no gesture stands in for it.
    /// (Until 2026-12-30 a local `allow` was held for a step-up here, so a Face ID alone
    /// released the action while the server was gone.)
    static func evaluateOrRefuse(_ service: DecisionService,
                                 _ request: AppDecisionRequest) async -> DecisionResult {
        do {
            let remote = try await service.evaluate(request)
            // Clamp with the LOCAL risk verdict: the control-plane request does not carry
            // request.localSignals, so newly detected screen capture, session staleness,
            // or lockout would be invisible to a healthy seeded remote actor. The local
            // answer may TIGHTEN the remote one but never relax it. The id stays: it is
            // still the decision the server recorded.
            var own = request
            own.localSignals = signals(for: remote, request)
            guard remote.source == .controlPlane,
                  let local = try? await LocalDecisionService().evaluate(own),
                  rank(local.outcome) > rank(remote.outcome) else {
                return remote
            }
            return DecisionResult(
                outcome: local.outcome,
                reasonCodes: remote.reasonCodes + local.reasonCodes + ["LOCAL_RISK_CLAMP"],
                explanation: "The control plane answered \(remote.outcome), but on-device signals require \(local.outcome) — the stricter verdict applies.",
                source: .controlPlane,
                decisionId: remote.decisionId,
                restsOnLiveRead: remote.restsOnLiveRead)
        } catch {
            return unanswered(why(error))
        }
    }

    /// The refusal that stands for "no usable answer".
    static func unanswered(_ why: String) -> DecisionResult {
        DecisionResult(outcome: .deny, reasonCodes: [unansweredReason],
                       explanation: "The decision service gave no usable answer (\(why)); nothing is released without one.",
                       source: .onDevice)
    }

    /// What failed, for the operator's log. Never the raw URL error: it can carry the
    /// address of the server.
    private static func why(_ error: Error) -> String {
        switch error {
        case DecisionServiceError.unreadable(let what): return what
        case DecisionServiceError.missingCredential: return "no credential is configured"
        case DecisionServiceError.notConfigured: return "no control plane is configured"
        case DecisionServiceError.invalidResponse: return "not an HTTP response"
        case let url as URLError: return "network error \(url.code.rawValue)"
        default: return "the configuration was refused"
        }
    }
}
