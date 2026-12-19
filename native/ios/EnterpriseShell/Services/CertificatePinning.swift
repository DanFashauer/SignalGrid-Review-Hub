import Foundation
import CommonCrypto

/// What the environment asks for. `misconfigured` is pinning switched on with nothing
/// valid to pin to: it must refuse, never fall back to an unpinned connection (#49).
enum PinningConfig: Equatable {
    case disabled
    case enforced(Set<String>)
    case misconfigured(String)
}

/// Pure pin decision (slice 1 of #49). No UIKit, no Security: the URLSession challenge
/// delegate that feeds it certificate DER bytes is a later slice.
enum CertificatePinning {
    static func config(environment: [String: String]) -> PinningConfig {
        guard environment["CERT_PINNING_ENABLED"] == "true" else { return .disabled }
        let entries = (environment["CERT_HASHES"] ?? "")
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard !entries.isEmpty else { return .misconfigured("pinning enabled but CERT_HASHES has no entries") }
        // The reason never echoes the entry's text.
        if entries.contains(where: { Data(base64Encoded: $0)?.count != 32 }) {
            return .misconfigured("pinning enabled but a CERT_HASHES entry is not a base64 SHA-256 hash")
        }
        return .enforced(Set(entries))
    }

    static func sha256Base64(_ der: Data) -> String {
        var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        der.withUnsafeBytes { _ = CC_SHA256($0.baseAddress, CC_LONG(der.count), &digest) }
        return Data(digest).base64EncodedString()
    }

    static func allows(_ config: PinningConfig, chain: [Data]) -> Bool {
        switch config {
        case .disabled: return true
        case .misconfigured: return false
        case .enforced(let pins): return chain.contains { pins.contains(sha256Base64($0)) }
        }
    }
}
