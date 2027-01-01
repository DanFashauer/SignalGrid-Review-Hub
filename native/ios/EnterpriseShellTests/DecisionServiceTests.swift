import XCTest

// In Xcode these sources are compiled directly into the test bundle (see
// `EnterpriseShellTests` in ../project.yml), so there is no module to import. Under
// SwiftPM (../Package.swift) the same files are a library, and this brings it in.
// `canImport` keeps one set of tests serving both, with no #if around the tests
// themselves — a divergence there is how two builds start proving different things.
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// A URLProtocol stub so the remote client can be tested against the real API
/// contract without a live server: request encoding and what each answer becomes.
final class StubURLProtocol: URLProtocol {
    /// (statusCode, body) to return, and a captured request for assertions.
    static var responder: ((URLRequest) -> (Int, Data))?
    static var failure: URLError?
    static var lastRequest: URLRequest?
    static var lastBody: Data?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        StubURLProtocol.lastRequest = request
        // URLProtocol strips httpBody into httpBodyStream; read it back for assertions.
        if let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            let bufSize = 1024
            let buf = UnsafeMutablePointer<UInt8>.allocate(capacity: bufSize)
            defer { buf.deallocate() }
            while stream.hasBytesAvailable {
                let read = stream.read(buf, maxLength: bufSize)
                if read <= 0 { break }
                data.append(buf, count: read)
            }
            stream.close()
            StubURLProtocol.lastBody = data
        } else {
            StubURLProtocol.lastBody = request.httpBody
        }

        if let failure = StubURLProtocol.failure {
            client?.urlProtocol(self, didFailWithError: failure)
            return
        }
        let (status, body) = StubURLProtocol.responder?(request) ?? (200, Data())
        let response = HTTPURLResponse(url: request.url!, statusCode: status,
                                       httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class DecisionServiceTests: XCTestCase {

    private func stubbedSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return URLSession(configuration: config)
    }

    private func request(_ signals: [DecisionEngine.Signal] = [.authenticated, .postureObserved]) -> AppDecisionRequest {
        AppDecisionRequest(workflowKey: "clinical-session", identityRef: "nurse-01",
                           deviceRef: "ipad-4b", localSignals: signals)
    }

    override func setUp() {
        super.setUp()
        StubURLProtocol.responder = nil
        StubURLProtocol.failure = nil
        StubURLProtocol.lastRequest = nil
        StubURLProtocol.lastBody = nil
    }

    // The on-device service matches the engine directly.
    func testLocalServiceMatchesEngine() async throws {
        let r = try await LocalDecisionService().evaluate(request([.authenticated, .postureObserved, .staleCheckin]))
        XCTAssertEqual(r.outcome, .step_up)
        XCTAssertTrue(r.reasonCodes.contains("POSTURE_STALE"))
        XCTAssertEqual(r.source, .onDevice)
    }

    private func remote() -> RemoteDecisionService {
        RemoteDecisionService(baseURL: URL(string: "https://cp.example")!, bearerToken: "tok-123", session: stubbedSession())
    }

    private func answer(_ body: String, status: Int = 200) {
        StubURLProtocol.responder = { _ in (status, Data(body.utf8)) }
    }

    /// What the served route answers (`artifacts/api-server/src/routes/v1.ts`), envelope fields included.
    private func served(_ assist: String, id: String = "dec_7", reasons: String = #"["R1"]"#) -> String {
        #"{"requestId":"req_1","timestamp":"2026-12-30T00:00:00.000Z","assist":"\#(assist)","decisionId":"\#(id)","reasons":\#(reasons)}"#
    }

    // The app asks the Assist wire: method, path, bearer, body, and a bounded wait.
    func testRemoteAsksTheAssistWire() async throws {
        answer(served("allow"))
        _ = try await remote().evaluate(request())

        let req = try XCTUnwrap(StubURLProtocol.lastRequest)
        XCTAssertEqual(req.httpMethod, "POST")
        // The api-server mounts /v1 under /api; the bare path is a 404.
        XCTAssertEqual(req.url?.path, "/api/v1/authorize")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok-123")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertEqual(req.timeoutInterval, 10)
        let body = try XCTUnwrap(StubURLProtocol.lastBody)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: body) as? [String: String],
                       ["workflowKey": "clinical-session", "identityRef": "nurse-01", "deviceRef": "ipad-4b"])
    }

    // Every outcome of the server arrives as itself, with its own reasons and its number.
    func testEveryOutcomeKeepsItsDecisionId() async {
        for want in [AppWorkflows.DecisionOutcome.allow, .step_up, .restrict, .deny] {
            answer(served(want.rawValue, id: "dec_\(want.rawValue)"))
            let r = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
            XCTAssertEqual(r.outcome, want)
            XCTAssertEqual(r.reasonCodes, ["R1"])
            XCTAssertEqual(r.decisionId, "dec_\(want.rawValue)")
            XCTAssertEqual(r.source, .controlPlane)
        }
    }

    // THE RULE OF THIS FILE: a configured control plane that gives no usable answer
    // refuses, although every local signal is healthy. Never allow, never step_up.
    func testNoUsableAnswerRefuses() async {
        let bodies: [(Int, String)] = [
            (500, ""), (401, ""), (403, served("allow")), (404, "<html>"), (503, served("allow")), (200, ""), (200, "<html>sign in</html>"),
            (200, #"{"assist":"allow"}"#), (200, #"{"assist":"allow","decisionId":" "}"#), (200, #"{"assist":"allow","decisionId":7}"#),
            (200, #"["allow"]"#), (200, #"{"decision":{"outcome":"allow","reasonCodes":[]},"plan":{"outcome":"allow"}}"#),
            (200, #"{"assist":"deny","assist":"allow","decisionId":"dec_1"}"#),
        ]
        for (status, body) in bodies {
            answer(body, status: status)
            let r = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
            XCTAssertEqual(r.outcome, .deny, "\(status) \(body)")
            XCTAssertEqual(r.reasonCodes, [DecisionServiceProvider.unansweredReason], "\(status) \(body)")
            XCTAssertNil(r.decisionId, "no server decision, no number: \(status) \(body)")
            XCTAssertEqual(r.source, .onDevice)
        }
    }

    func testServerGoneRefusesAndSaysWhy() async {
        for code in [URLError.Code.cannotConnectToHost, .notConnectedToInternet, .timedOut] {
            StubURLProtocol.failure = URLError(code)
            let r = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
            XCTAssertEqual(r.outcome, .deny)
            XCTAssertEqual(r.reasonCodes, ["REMOTE_UNAVAILABLE_DENY"])
            XCTAssertTrue(r.explanation.contains("\(code.rawValue)"), r.explanation)
            XCTAssertFalse(r.explanation.contains("cp.example"), "the address does not belong in a log line")
        }
        StubURLProtocol.failure = nil
        answer("", status: 503)
        let r = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
        XCTAssertTrue(r.explanation.contains("HTTP 503"), r.explanation)
    }

    // An answer this client does not understand, about a decision that WAS recorded:
    // deny, and the number stays so that the operator can find it.
    func testUnknownWordDeniesAndKeepsTheNumber() async {
        for body in [served("banana"), served("allow", reasons: #""all fine""#)] {
            answer(body)
            let r = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
            XCTAssertEqual(r.outcome, .deny)
            XCTAssertEqual(r.decisionId, "dec_7")
        }
    }

    // Over the wire, from the server's words to the outcome: only `live`, and only for a phone
    // whose name came from outside, stands in for the posture the phone cannot read.
    func testOnlyALiveAnswerStandsInForUnreadPosture() async {
        func outcome(_ word: String?, named: Bool = true) async -> AppWorkflows.DecisionOutcome {
            answer(word.map { #"{"assist":"allow","decisionId":"dec_7","reasons":[],"basis":\#($0)}"# } ?? served("allow"))
            var r = request([.authenticated])
            r.deviceNamedFromOutside = named
            return await DecisionServiceProvider.evaluateOrRefuse(remote(), r).outcome
        }
        let live = await outcome(#""live""#)
        XCTAssertEqual(live, .allow)
        for word in [nil, #""sample""#, #""unknown""#, #""LIVE""#, #""live ""#, "true", "null", #"["live"]"#] {
            let got = await outcome(word)
            XCTAssertEqual(got, .step_up, word ?? "no word")
        }
        let invented = await outcome(#""live""#, named: false)
        XCTAssertEqual(invented, .step_up)
    }

    // The device may tighten a server allow, never relax a server refusal.
    func testLocalRiskOnlyTightens() async {
        answer(served("allow"))
        let tightened = await DecisionServiceProvider.evaluateOrRefuse(
            remote(), request([.authenticated, .postureObserved, .nonCompliant]))
        XCTAssertEqual(tightened.outcome, .restrict)
        XCTAssertTrue(tightened.reasonCodes.contains("LOCAL_RISK_CLAMP"))
        XCTAssertEqual(tightened.decisionId, "dec_7")
        answer(served("deny"))
        let kept = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
        XCTAssertEqual(kept.outcome, .deny)
    }

    // Only the simulator demo lets the on-device engine answer. No control plane is a refusal,
    // and so is a forgotten token: neither is a reason to decide on the device.
    func testProviderSelection() async {
        XCTAssertTrue(DecisionServiceProvider.resolve(backendURL: nil, bearerToken: "t", demo: true) is LocalDecisionService)
        let nobody = await DecisionServiceProvider.evaluateOrRefuse(DecisionServiceProvider.resolve(backendURL: nil, bearerToken: "t"), request())
        XCTAssertEqual(nobody.outcome, .deny)
        XCTAssertEqual(nobody.reasonCodes, [DecisionServiceProvider.unansweredReason])
        XCTAssertTrue(nobody.explanation.contains("no control plane"), nobody.explanation)
        XCTAssertTrue(DecisionServiceProvider.resolve(backendURL: URL(string: "https://x")!, bearerToken: "t") is RemoteDecisionService)
        for token in [nil, ""] {
            let service = DecisionServiceProvider.resolve(backendURL: URL(string: "https://x")!, bearerToken: token)
            let r = await DecisionServiceProvider.evaluateOrRefuse(service, request())
            XCTAssertEqual(r.outcome, .deny)
            XCTAssertTrue(r.explanation.contains("no credential"), r.explanation)
        }
    }

    // One line before each request, also when nobody answers; none when nothing is sent.
    func testTheRequestIsWrittenBeforeItLeaves() async {
        var written: [String] = []
        DecisionTrace.write = { written.append($0) }
        defer { DecisionTrace.write = { _ in } }
        answer(served("allow"))
        _ = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
        XCTAssertEqual(written, ["assist_request route=authorize"])
        StubURLProtocol.failure = URLError(.cannotConnectToHost)
        _ = await DecisionServiceProvider.evaluateOrRefuse(remote(), request())
        XCTAssertEqual(written.count, 2)
        _ = await DecisionServiceProvider.evaluateOrRefuse(UnavailableDecisionService(error: DecisionServiceError.notConfigured), request())
        XCTAssertEqual(written.count, 2)
    }

    // One line per decision, and nothing from the network can add a field to it.
    func testDecisionTrace() {
        XCTAssertEqual(DecisionTrace.line(.hostApp, outcome: "allow", decisionId: "dec_7", reasons: ["A", "B"]),
                       "assist_decision scope=host_app outcome=allow decision=dec_7 reasons=A|B")
        XCTAssertTrue(DecisionTrace.line(.hostApp, outcome: "allow", decisionId: "dec_7", reasons: ["A"], noZoneRule: true).hasSuffix(" reasons=A zone=none"))
        XCTAssertEqual(DecisionTrace.line(.sessionStart, outcome: "deny", decisionId: nil, reasons: []),
                       "assist_decision scope=session_start outcome=deny decision=none reasons=none")
        XCTAssertEqual(DecisionTrace.line(.applied, outcome: "deny outcome=allow", decisionId: "x\ndecision=y", reasons: ["é|z"]),
                       "assist_decision scope=applied outcome=deny?outcome?allow decision=x?decision?y reasons=??z")
    }

    // One answer is good for 60 seconds of a clock nobody can set; anything unclear is old.
    func testAnswerAge() {
        XCTAssertFalse(AnswerAge.tooOld(answeredAt: 100, now: 100))
        XCTAssertFalse(AnswerAge.tooOld(answeredAt: 100, now: 160))
        XCTAssertTrue(AnswerAge.tooOld(answeredAt: 100, now: 160.1))
        XCTAssertTrue(AnswerAge.tooOld(answeredAt: 100, now: 99), "a time from the future")
        XCTAssertTrue(AnswerAge.tooOld(answeredAt: nil, now: 0))
        XCTAssertTrue(AnswerAge.tooOld(answeredAt: .nan, now: 0))
    }

    private func allowed(_ id: String) -> DecisionResult {
        DecisionResult(outcome: .allow, reasonCodes: ["OK"], explanation: "", source: .controlPlane, decisionId: id)
    }

    // Asked for at 100, and it comes at 161: a slow server, or an app that iOS suspended.
    func testAnAllowThatComesTooLateReleasesNothing() {
        var now = 100.0
        let gate = AnswerGate(now: { now }, state: { "" })
        var seen: [AppWorkflows.DecisionOutcome?] = []
        let action = { seen.append(gate.decision?.outcome) }

        XCTAssertEqual(gate.run(action), .mustAsk, "no answer yet: ask")
        let question = gate.ask(about: "")
        now = 161
        let kept = gate.publish(allowed("dec_1"), to: question)
        gate.takeWaiting()?()

        XCTAssertEqual(kept?.outcome, .deny)
        XCTAssertEqual(kept?.reasonCodes, [DecisionServiceProvider.unansweredReason])
        XCTAssertNil(kept?.decisionId)
        XCTAssertEqual(seen, [.deny])
        XCTAssertEqual(gate.run(action), .mustAsk, "the next tap asks again")
    }

    // The answer comes in time, and the action comes back to it only later (a Face ID or
    // a confirmation that stayed open).
    func testAnActionThatComesBackLateAsksAgain() {
        var now = 100.0
        let gate = AnswerGate(now: { now }, state: { "" })
        var seen: [String?] = []
        let action = { seen.append(gate.decision?.decisionId) }

        _ = gate.publish(allowed("dec_1"), to: gate.ask(about: ""))
        now = 160
        XCTAssertEqual(gate.run(action), .ran, "still good: runs at once")
        now = 161
        XCTAssertEqual(gate.run(action), .mustAsk, "too old: ask")
        XCTAssertEqual(gate.run(action), .waits, "a second tap while it waits is dropped")
        XCTAssertEqual(seen, ["dec_1"])
        _ = gate.publish(allowed("dec_2"), to: gate.ask(about: ""))
        gate.takeWaiting()?()
        XCTAssertNil(gate.takeWaiting(), "it runs once")
        XCTAssertEqual(seen, ["dec_1", "dec_2"])
    }

    // The 60 seconds run from the question, not from the arrival of the answer.
    func testTheAgeCountsFromTheQuestion() {
        var now = 100.0
        let gate = AnswerGate(now: { now }, state: { "" })
        let question = gate.ask(about: "")
        now = 140
        XCTAssertEqual(gate.publish(allowed("dec_1"), to: question)?.outcome, .allow)
        now = 161
        XCTAssertEqual(gate.run {}, .mustAsk)
    }

    // "Nobody answered" is not kept for 60 seconds: the next tap asks again at once.
    func testARefusalForNoAnswerIsAskedAgainAtOnce() {
        let gate = AnswerGate(now: { 100 }, state: { "" })
        _ = gate.publish(DecisionServiceProvider.unanswered("no answer"), to: gate.ask(about: ""))
        XCTAssertEqual(gate.run {}, .mustAsk)
    }

    // The device sees a change (screen recording, a stale session) and asks again: a tap
    // before the answer must not run on the `allow` from before the change.
    func testNothingRunsOnTheOldAnswerWhileAQuestionIsOut() {
        var now = 100.0
        let gate = AnswerGate(now: { now }, state: { "" })
        var seen: [AppWorkflows.DecisionOutcome?] = []
        let action = { seen.append(gate.decision?.outcome) }

        _ = gate.publish(allowed("dec_1"), to: gate.ask(about: ""))
        now = 110
        let question = gate.ask(about: "")
        now = 119
        XCTAssertEqual(gate.run(action), .waits, "the question is out already: nobody asks twice")
        XCTAssertEqual(gate.run(action), .waits, "a second tap is dropped")
        XCTAssertEqual(seen, [])

        let refused = DecisionResult(outcome: .deny, reasonCodes: ["SECURITY_RISK_ESCALATION"], explanation: "",
                                     source: .controlPlane, decisionId: "dec_2")
        _ = gate.publish(refused, to: question)
        gate.takeWaiting()?()
        XCTAssertEqual(seen, [.deny])
        XCTAssertEqual(gate.run(action), .ran, "answered: the refusal is good for its 60 seconds")
    }

    func testNothingRunsAfterTheScreenIsClosed() {
        var now = 100.0
        let gate = AnswerGate(now: { now }, state: { "" })
        var ran = 0
        _ = gate.publish(allowed("dec_1"), to: gate.ask(about: ""))
        now = 200
        XCTAssertEqual(gate.run { ran += 1 }, .mustAsk)
        let question = gate.ask(about: "")

        gate.close()
        _ = gate.publish(allowed("dec_2"), to: question)
        gate.takeWaiting()?()
        XCTAssertEqual(gate.run { ran += 1 }, .waits, "a fresh allow is there, and still nothing runs")
        gate.takeWaiting()?()
        XCTAssertEqual(ran, 0)
    }

    // The session runs out while the answer is on its way, and no poll has seen it yet: the
    // waiting action must not run on an answer about the state before.
    func testAnAnswerForAnotherStateReleasesNothing() {
        var now = 100.0, state = "fresh"
        let gate = AnswerGate(now: { now }, state: { state })
        var seen: [String?] = []
        let action = { seen.append(gate.decision?.decisionId) }
        XCTAssertTrue(gate.stateChanged, "never asked")
        _ = gate.publish(allowed("dec_1"), to: gate.ask(about: state))
        now = 161
        XCTAssertEqual(gate.run(action), .mustAsk)
        let before = gate.ask(about: state)
        state = "expired"

        XCTAssertNil(gate.publish(allowed("dec_2"), to: before), "ask again")
        XCTAssertEqual(gate.decision?.decisionId, "dec_1", "it is not stored")
        XCTAssertEqual(gate.run {}, .mustAsk, "a tap meanwhile asks at once, and is dropped")
        XCTAssertEqual(seen, [])

        let after = gate.ask(about: state)
        XCTAssertFalse(gate.stateChanged)
        XCTAssertEqual(gate.run {}, .waits)
        XCTAssertNotNil(gate.publish(allowed("dec_3"), to: after))
        gate.takeWaiting()?()
        XCTAssertEqual(seen, ["dec_3"], "the first action, once, on the answer for the new state")
    }

    private func state(screenCaptured: Bool = false, stale: Bool = false, lockedOut: Bool = false,
                       sessionId: String? = "s", userId: String? = "u", zoneRule: ZoneRule = .declaredNone,
                       device: DeviceName = DeviceName(ref: "phone-1", givenFromOutside: true),
                       server: URL? = URL(string: "https://a.example")) -> LiveState {
        LiveState(screenCaptured: screenCaptured, stale: stale, lockedOut: lockedOut, sessionId: sessionId,
                  userId: userId, zoneRule: zoneRule, device: device, server: server)
    }

    // The management system changes a setting while the screen is open: the `allow` from before
    // releases nothing more, and an answer still on its way does not count either.
    func testAChangedSettingEndsTheAnswer() {
        var rule = ZoneRule.declaredNone
        var name = DeviceName(ref: "phone-1", givenFromOutside: true)
        let gate = AnswerGate(now: { 100 }, state: { self.state(zoneRule: rule, device: name).text })
        var ran = 0
        func ask() -> AnswerGate.Question { gate.ask(about: state(zoneRule: rule, device: name).text) }
        XCTAssertNotNil(gate.publish(allowed("dec_1"), to: ask()))
        XCTAssertEqual(gate.run { ran += 1 }, .ran)

        rule = .zone("Ward 4")
        XCTAssertTrue(gate.stateChanged, "the poll asks again")
        XCTAssertEqual(gate.run { ran += 1 }, .mustAsk)
        XCTAssertEqual(ran, 1)

        let onItsWay = ask()
        name = DeviceName(ref: "phone-2", givenFromOutside: true)
        XCTAssertNil(gate.publish(allowed("dec_2"), to: onItsWay), "ask again")
        XCTAssertEqual(ran, 1)
    }

    // The question is built, and the session runs out before it goes out: the answer is about the
    // session as it was, so it must not count for the state the gate would read now.
    func testAChangeBetweenTheReadAndTheQuestionReleasesNothing() {
        var expired = false
        func live() -> LiveState {
            state(stale: expired, sessionId: "sess_1")
        }
        let gate = AnswerGate(now: { 100 }, state: { live().text })
        var ran = 0
        let read = live()
        expired = true
        let question = gate.ask(about: read.text)
        XCTAssertTrue(gate.stateChanged, "the next poll asks again")
        XCTAssertEqual(gate.run { ran += 1 }, .mustAsk)
        XCTAssertNil(gate.publish(allowed("dec_1"), to: question), "ask again")
        XCTAssertNil(gate.decision)
        XCTAssertEqual(ran, 0)

        // Every field that an answer depends on is in the comparison, and the name is not.
        let others = [state(screenCaptured: true), state(stale: true), state(lockedOut: true),
                      state(sessionId: "t"), state(sessionId: nil),
                      state(zoneRule: .notDeclared), state(zoneRule: .zone("none")), state(zoneRule: .zone("Ward 4")),
                      state(device: DeviceName(ref: "other", givenFromOutside: true)),
                      state(device: DeviceName(ref: "phone-1", givenFromOutside: false)),
                      state(server: URL(string: "https://b.example")), state(server: nil)]
        XCTAssertEqual(Set(([state()] + others).map(\.text)).count, 13)
        XCTAssertEqual(state(userId: "somebody else").text, state().text)
    }

    // A good answer, and then the state changes: a tap does not wait for the poll to see it.
    func testATapAfterAChangeAsksFirst() {
        var state = "fresh"
        let gate = AnswerGate(now: { 100 }, state: { state })
        var ran = 0
        _ = gate.publish(allowed("dec_1"), to: gate.ask(about: state))
        XCTAssertEqual(gate.run { ran += 1 }, .ran)
        state = "locked out"
        XCTAssertEqual(gate.run { ran += 1 }, .mustAsk)
        XCTAssertEqual(ran, 1)
    }
}
