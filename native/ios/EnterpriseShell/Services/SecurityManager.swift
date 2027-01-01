import Foundation

/// Service for security-related functionality including rate limiting and validation
final class SecurityManager {
    
    // MARK: - Singleton
    
    static let shared = SecurityManager()
    
    // MARK: - Configuration
    
    struct SecurityConfig {
        // Rate limiting
        var maxBadgeAttemptsPerMinute: Int = 5
        var maxAuthAttemptsPerMinute: Int = 3
        var lockoutDuration: TimeInterval = 300 // 5 minutes
        
        // Badge validation
        var minBadgeLength: Int = 4
        var maxBadgeLength: Int = 32
        var requireAlphanumericBadge: Bool = true
        
        var requestTimeout: TimeInterval = 30
    }
    
    // MARK: - Properties
    
    private var config: SecurityConfig = SecurityConfig()
    
    // Rate limiting tracking
    private var badgeAttemptTimestamps: [String: [Date]] = [:]
    private var authAttemptTimestamps: [Date] = []
    private var isLockedOut: Bool = false
    private var lockoutEndTime: Date?
    private let rateLimitQueue = DispatchQueue(label: "com.enterprise.shell.rateLimit")
    
    // MARK: - Initialization
    
    private init() {}
    
    // MARK: - Configuration
    
    func configure(with config: SecurityConfig) {
        self.config = config
    }
    
    // MARK: - Rate Limiting
    
    /// Check if badge scan is allowed (rate limiting)
    func isBadgeScanAllowed(badgeId: String) -> (allowed: Bool, reason: String?) {
        return rateLimitQueue.sync {
            // Check lockout
            if isLockedOut {
                if let endTime = lockoutEndTime, Date() >= endTime {
                    isLockedOut = false
                    lockoutEndTime = nil
                    badgeAttemptTimestamps.removeAll()
                } else {
                    return (false, "Device is locked due to too many failed attempts")
                }
            }
            
            let now = Date()
            let oneMinuteAgo = now.addingTimeInterval(-60)
            
            // Get or create timestamp array for this badge
            var timestamps = badgeAttemptTimestamps[badgeId] ?? []
            timestamps = timestamps.filter { $0 > oneMinuteAgo }
            
            if timestamps.count >= config.maxBadgeAttemptsPerMinute {
                // Trigger lockout
                isLockedOut = true
                lockoutEndTime = now.addingTimeInterval(config.lockoutDuration)
                
                AuditLogger.shared.log(event: .securityLockout, metadata: [
                    "badgeId": maskBadgeId(badgeId),
                    "reason": "max_attempts_exceeded",
                    "duration": String(config.lockoutDuration)
                ])
                
                return (false, "Too many failed attempts. Please try again later.")
            }
            
            timestamps.append(now)
            badgeAttemptTimestamps[badgeId] = timestamps
            
            return (true, nil)
        }
    }
    
    /// Check if authentication attempt is allowed
    func isAuthAttemptAllowed() -> Bool {
        return rateLimitQueue.sync {
            let now = Date()
            let oneMinuteAgo = now.addingTimeInterval(-60)
            
            // Clean old timestamps
            authAttemptTimestamps = authAttemptTimestamps.filter { $0 > oneMinuteAgo }
            
            if authAttemptTimestamps.count >= config.maxAuthAttemptsPerMinute {
                AuditLogger.shared.log(event: .securityRateLimitExceeded, metadata: [
                    "type": "auth_attempts",
                    "count": String(authAttemptTimestamps.count)
                ])
                return false
            }
            
            authAttemptTimestamps.append(now)
            return true
        }
    }
    
    /// Record a failed attempt
    func recordFailedAttempt(type: FailedAttemptType) {
        rateLimitQueue.async { [weak self] in
            guard let self = self else { return }
            
            AuditLogger.shared.log(event: .securityFailedAttempt, metadata: [
                "type": type.rawValue,
                "timestamp": ISO8601DateFormatter().string(from: Date())
            ])
            
            // Check if we should trigger lockout
            if type == .badgeValidation {
                // Already handled in isBadgeScanAllowed
            }
        }
    }
    
    enum FailedAttemptType: String {
        case badgeValidation = "badge_validation"
        case authentication = "authentication"
        case tokenExchange = "token_exchange"
        case enrollment = "enrollment"
    }
    
    // MARK: - Badge Validation
    
    /// Validate badge ID format
    func validateBadgeId(_ badgeId: String) -> (valid: Bool, error: String?) {
        let trimmed = badgeId.trimmingCharacters(in: .whitespacesAndNewlines)
        
        // Check length
        if trimmed.count < config.minBadgeLength {
            return (false, "Badge ID is too short (minimum \(config.minBadgeLength) characters)")
        }
        
        if trimmed.count > config.maxBadgeLength {
            return (false, "Badge ID is too long (maximum \(config.maxBadgeLength) characters)")
        }
        
        // Check for alphanumeric if required
        if config.requireAlphanumericBadge {
            let alphanumeric = CharacterSet.alphanumerics
            if trimmed.unicodeScalars.contains(where: { !alphanumeric.contains($0) }) {
                return (false, "Badge ID must be alphanumeric")
            }
        }
        
        // Check for injection attempts
        if containsSuspiciousPatterns(trimmed) {
            AuditLogger.shared.log(event: .securitySuspiciousBadge, metadata: [
                "badgeId": maskBadgeId(trimmed),
                "reason": "suspicious_pattern_detected"
            ])
            return (false, "Invalid badge format")
        }
        
        return (true, nil)
    }
    
    /// Check for suspicious patterns in badge ID
    private func containsSuspiciousPatterns(_ badgeId: String) -> Bool {
        let suspiciousPatterns = [
            "..",           // Path traversal
            "<script",      // XSS
            "javascript:",  // XSS
            "onerror=",     // XSS
            "onclick=",     // XSS
            "' OR '",       // SQL injection
            "' OR \"",       // SQL injection
            "--",           // SQL injection
            "UNION",        // SQL injection
            "SELECT",       // SQL injection
            "DROP",         // SQL injection
            "DELETE",       // SQL injection
            "<%",           // Template injection
            "%>"            // Template injection
        ]
        
        let lowercased = badgeId.lowercased()
        return suspiciousPatterns.contains { lowercased.contains($0.lowercased()) }
    }
    
    // MARK: - URL Sanitization
    
    /// Sanitize string for URL query parameters
    static func sanitizeForURL(_ value: String) -> String {
        // First try standard URL encoding
        if let encoded = value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            // Additional sanitization to prevent encoding attacks
            let sanitized = encoded
                .replacingOccurrences(of: "%00", with: "")  // Remove null bytes
                .replacingOccurrences(of: "%0a", with: "")  // Remove newlines
                .replacingOccurrences(of: "%0d", with: "")  // Remove carriage returns
            return sanitized
        }
        return value
    }
    
    // MARK: - Privacy
    
    /// Mask badge ID for privacy
    func maskBadgeId(_ badgeId: String) -> String {
        guard badgeId.count > 4 else {
            return "****"
        }
        let prefix = badgeId.prefix(2)
        let suffix = badgeId.suffix(2)
        return "\(prefix)****\(suffix)"
    }
    
    // MARK: - Security Status
    
    /// Get current security status
    func getSecurityStatus() -> [String: Any] {
        return rateLimitQueue.sync {
            var status: [String: Any] = [
                "isLockedOut": isLockedOut,
                "rateLimitConfig": [
                    "maxBadgeAttemptsPerMinute": config.maxBadgeAttemptsPerMinute,
                    "maxAuthAttemptsPerMinute": config.maxAuthAttemptsPerMinute,
                    "lockoutDuration": config.lockoutDuration
                ]
            ]
            
            if let lockoutEnd = lockoutEndTime {
                status["lockoutEndTime"] = ISO8601DateFormatter().string(from: lockoutEnd)
            }
            
            return status
        }
    }
    
    /// Reset rate limiting (for testing or admin)
    func resetRateLimiting() {
        rateLimitQueue.async { [weak self] in
            self?.badgeAttemptTimestamps.removeAll()
            self?.authAttemptTimestamps.removeAll()
            self?.isLockedOut = false
            self?.lockoutEndTime = nil
        }
    }
}
