import Foundation

/// Which sign-in is the running one. An answer from the server can arrive after its sign-in was
/// dropped; it must not open a session for the next person, nor throw that person out.
struct SignInAttempt {
    private var latest = 0
    private var running = false

    /// A sign-in begins. The number goes along with its work.
    mutating func begin() -> Int {
        latest += 1
        running = true
        return latest
    }

    /// Back at the badge screen: no answer counts any more.
    mutating func drop() {
        running = false
    }

    func isRunning(_ number: Int) -> Bool {
        running && number == latest
    }
}

/// The sign-in whose token the requests carry. An older one that ends or renews late changes
/// nothing of it.
struct KeptSignIn {
    private(set) var token: String?
    private(set) var expiresAt: Date?

    mutating func keep(_ token: String, until expiresAt: Date?) {
        self.token = token
        self.expiresAt = expiresAt
    }

    mutating func renew(_ token: String, until expiresAt: Date) {
        guard token == self.token else { return }
        self.expiresAt = expiresAt
    }

    /// True when it was the kept one.
    mutating func forget(_ token: String) -> Bool {
        guard token == self.token else { return false }
        self = KeptSignIn()
        return true
    }
}
