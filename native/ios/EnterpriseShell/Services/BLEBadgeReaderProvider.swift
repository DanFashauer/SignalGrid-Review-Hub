import Foundation

// MARK: - Settings

/// The two IDs the Bluetooth reader is configured with: the service it searches for
/// and the one characteristic in it that carries the badge number. There is no default
/// for either, and no value exists unless both are well formed.
struct BLEBadgeReaderSettings: Equatable {

    let serviceUUID: String
    let characteristicUUID: String

    /// Nil unless BOTH IDs are present and well formed.
    init?(serviceUUID: String?, characteristicUUID: String?) {
        guard let service = serviceUUID, Self.isWellFormed(service),
              let characteristic = characteristicUUID, Self.isWellFormed(characteristic) else {
            return nil
        }
        self.serviceUUID = service
        self.characteristicUUID = characteristic
    }

    /// Why no reader can be built from these IDs, or nil when one can. Names each
    /// setting that is missing or malformed; the lock screen shows this text.
    static func unavailableReason(serviceUUID: String?, characteristicUUID: String?) -> String? {
        let problems = [
            problem(serviceUUID, setting: "badge_reader_service_uuid"),
            problem(characteristicUUID, setting: "badge_reader_characteristic_uuid")
        ].compactMap { $0 }
        guard !problems.isEmpty else { return nil }
        return "Bluetooth LE badge reader (bluetooth_le) is not configured: "
            + problems.joined(separator: "; ")
    }

    private static func problem(_ value: String?, setting: String) -> String? {
        guard let value = value, !value.isEmpty else { return "\(setting) is not set" }
        return isWellFormed(value) ? nil : "\(setting) is not a valid UUID"
    }

    /// The three string forms `CBUUID(string:)` takes: 4 or 8 hex digits, or a full
    /// UUID. Any other string makes that initializer raise, so it is refused here.
    static func isWellFormed(_ value: String) -> Bool {
        switch value.utf8.count {
        case 4, 8:
            return value.utf8.allSatisfy { byte in
                switch byte {
                case UInt8(ascii: "0")...UInt8(ascii: "9"),
                     UInt8(ascii: "a")...UInt8(ascii: "f"),
                     UInt8(ascii: "A")...UInt8(ascii: "F"):
                    return true
                default:
                    return false
                }
            }
        case 36:
            return UUID(uuidString: value) != nil
        default:
            return false
        }
    }
}

// The logic tests compile this file for the settings above only (see ../../project.yml
// and ../../Package.swift). The app target never sets this condition.
#if !HERMETIC_TESTS
import CoreBluetooth

// MARK: - BLE Badge Reader Provider

/// BLE Badge Reader Provider implementing BadgeReaderProvider protocol
/// 
/// This provider scans for BLE badge readers using CoreBluetooth and processes
/// badge scan events. It integrates with SecurityManager for validation.
///
/// ## Features:
/// - CoreBluetooth scanning for the one configured service UUID
/// - Automatic reconnection with backoff
/// - Security validation via SecurityManager
/// - RSSI telemetry
/// - Connection state management
///
/// ## Payload Modes Supported:
/// - Mode A: Notify characteristic emits ASCII badge string (preferred)
/// - Mode B: BLE HID keyboard wedge (fallback - handled by KeyboardWedgeBadgeReaderProvider)
///
final class BLEBadgeReaderProvider: NSObject, BadgeReaderProvider {
    
    // MARK: - BadgeReaderProvider Protocol
    
    var providerId: String { "ble_\(uuidPrefix)" }
    var displayName: String { "BLE Badge Reader" }
    var isConnected: Bool { connectedPeripheral?.state == .connected }
    
    weak var delegate: BadgeReaderProviderDelegate?
    
    // MARK: - Configuration
    
    /// The one service to scan for and discover.
    private let serviceUUID: CBUUID
    
    /// The one characteristic in that service that carries badge data.
    private let characteristicUUID: CBUUID
    
    // MARK: - BLE State
    
    private var centralManager: CBCentralManager!
    private var connectedPeripheral: CBPeripheral?
    private var discoveredCharacteristics: [CBUUID: CBCharacteristic] = [:]
    
    // MARK: - Telemetry
    
    private var lastScanAt: Date?
    private var lastRSSI: Int = 0
    private var connectionState: ConnectionState = .disconnected
    
    // MARK: - Reconnection
    
    private var reconnectAttempts = 0
    private let maxReconnectAttempts = 5
    private var reconnectTimer: Timer?
    
    // MARK: - State
    
    private let uuidPrefix: String
    
    // MARK: - Initialization
    
    init(settings: BLEBadgeReaderSettings) {
        self.serviceUUID = CBUUID(string: settings.serviceUUID)
        self.characteristicUUID = CBUUID(string: settings.characteristicUUID)
        self.uuidPrefix = String(UUID().uuidString.prefix(8))
        super.init()
        centralManager = CBCentralManager(delegate: self, queue: DispatchQueue(label: "com.enterprise.shell.ble.reader"))
    }
    
    // MARK: - BadgeReaderProvider Methods
    
    func setup() {
        // CBCentralManager will call centralManagerDidUpdateState when powered on
        AuditLogger.shared.log(event: .badgeReaderProviderInitialized, metadata: [
            "provider": displayName,
            "type": BadgeReaderType.bluetoothLE.rawValue
        ])
    }
    
    func teardown() {
        stopScanning()
        disconnect()
        cancelReconnectTimer()
    }
    
    func resetReaderState() {
        discoveredCharacteristics.removeAll()
        reconnectAttempts = 0
    }
    
    func sendCommand(_ command: Data) throws {
        guard let peripheral = connectedPeripheral,
              peripheral.state == .connected else {
            throw BadgeReaderProviderError.notConnected
        }
        
        // Find writable characteristic and send command
        // Implementation depends on specific reader protocol
        throw BadgeReaderProviderError.notSupported
    }
    
    // MARK: - Scanning
    
    private func startScanning() {
        guard centralManager.state == .poweredOn else {
            return
        }
        
        connectionState = .scanning
        
        let options: [String: Any] = [
            CBCentralManagerScanOptionAllowDuplicatesKey: false
        ]
        
        centralManager.scanForPeripherals(withServices: [serviceUUID], options: options)
        
        AuditLogger.shared.log(event: .badgeReaderProviderStateChange, metadata: [
            "provider": providerId,
            "state": "scanning"
        ])
    }
    
    private func stopScanning() {
        centralManager.stopScan()
        connectionState = .disconnected
    }
    
    // MARK: - Connection
    
    private func connect(to peripheral: CBPeripheral) {
        stopScanning()
        
        connectedPeripheral = peripheral
        peripheral.delegate = self
        connectionState = .connecting
        
        centralManager.connect(peripheral, options: nil)
        
        AuditLogger.shared.log(event: .badgeReaderProviderStateChange, metadata: [
            "provider": providerId,
            "peripheral": peripheral.name ?? "unknown",
            "state": "connecting"
        ])
    }
    
    private func disconnect() {
        if let peripheral = connectedPeripheral {
            centralManager.cancelPeripheralConnection(peripheral)
        }
        connectedPeripheral = nil
        discoveredCharacteristics.removeAll()
        connectionState = .disconnected
    }
    
    // MARK: - Reconnection
    
    private func scheduleReconnect() {
        guard reconnectAttempts < maxReconnectAttempts else {
            AuditLogger.shared.log(event: .badgeReaderProviderError, metadata: [
                "provider": providerId,
                "error": "max_reconnect_attempts_exceeded"
            ])
            
            delegate?.badgeReader(self, didFailWithError: BadgeReaderProviderError.notConnected)
            return
        }
        
        reconnectAttempts += 1
        
        // Exponential backoff: 1s, 2s, 4s, 8s, 16s
        let delay = pow(2.0, Double(reconnectAttempts - 1))
        
        reconnectTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            self?.attemptReconnect()
        }
    }
    
    private func attemptReconnect() {
        if let peripheral = connectedPeripheral {
            connect(to: peripheral)
        } else {
            startScanning()
        }
    }
    
    private func cancelReconnectTimer() {
        reconnectTimer?.invalidate()
        reconnectTimer = nil
    }
    
    // MARK: - Badge Payload Processing
    
    private func handleBadgePayload(_ data: Data) {
        // Mode A: ASCII string payload (preferred)
        guard let raw = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else {
            // Mode B: BLE HID keyboard wedge - not handled here
            // (handled by KeyboardWedgeBadgeReaderProvider)
            return
        }
        
        processBadge(raw)
    }
    
    private func processBadge(_ badgeId: String) {
        // SECURITY: Validate badge format first
        let validation = SecurityManager.shared.validateBadgeId(badgeId)
        if !validation.valid {
            AuditLogger.shared.log(event: .securitySuspiciousBadge, metadata: [
                "provider": providerId,
                "badgeId": SecurityManager.shared.maskBadgeId(badgeId),
                "reason": validation.error ?? "invalid_format"
            ])
            delegate?.badgeReader(self, didFailWithError: BadgeReaderProviderError.invalidBadgeLength)
            return
        }
        
        // SECURITY: rate-limit/lockout is enforced once, centrally, at the session
        // chokepoint (SessionStateManager.badgeRejection). It must NOT be called
        // here too: isBadgeScanAllowed is stateful (it records an attempt), so a
        // second call per scan would double-count and lock the reader out at half
        // the configured threshold. Format is still validated above.
        lastScanAt = Date()
        
        AuditLogger.shared.log(event: .badgeReceived, metadata: [
            "provider": providerId,
            "badgeId": SecurityManager.shared.maskBadgeId(badgeId),
            "transport": BadgeReaderType.bluetoothLE.rawValue,
            "rssi": String(lastRSSI)
        ])
        
        delegate?.badgeReader(self, didReadBadge: badgeId)
    }
    
    // MARK: - Connection State
    
    enum ConnectionState {
        case disconnected
        case scanning
        case connecting
        case connected
    }
}

// MARK: - CBCentralManagerDelegate

extension BLEBadgeReaderProvider: CBCentralManagerDelegate {
    
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            startScanning()
        case .poweredOff, .unauthorized, .unsupported:
            stopScanning()
            connectionState = .disconnected
        default:
            break
        }
    }
    
    func centralManager(_ central: CBCentralManager,
                        didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any],
                        rssi RSSI: NSNumber) {
        
        lastRSSI = RSSI.intValue
        
        // Filter by name if needed (example: only connect to HID devices)
        // let name = peripheral.name ?? ""
        // guard name.hasPrefix("HID") || name.hasPrefix("Badge") else { return }
        
        // Connect to first discovered peripheral (MVP)
        connect(to: peripheral)
    }
    
    func centralManager(_ central: CBCentralManager,
                        didConnect peripheral: CBPeripheral) {
        
        connectionState = .connected
        reconnectAttempts = 0
        
        AuditLogger.shared.log(event: .badgeReaderDidConnect, metadata: [
            "provider": providerId,
            "peripheral": peripheral.name ?? "unknown"
        ])
        
        delegate?.badgeReaderDidConnect(self)
        
        // Discover the configured service only
        peripheral.discoverServices([serviceUUID])
    }
    
    func centralManager(_ central: CBCentralManager,
                        didFailToConnect peripheral: CBPeripheral,
                        error: Error?) {
        
        connectionState = .disconnected
        
        AuditLogger.shared.log(event: .badgeReaderProviderError, metadata: [
            "provider": providerId,
            "error": error?.localizedDescription ?? "connection_failed"
        ])
        
        // Attempt reconnection
        scheduleReconnect()
    }
    
    func centralManager(_ central: CBCentralManager,
                        didDisconnectPeripheral peripheral: CBPeripheral,
                        error: Error?) {
        
        connectionState = .disconnected
        discoveredCharacteristics.removeAll()
        
        AuditLogger.shared.log(event: .badgeReaderDidDisconnect, metadata: [
            "provider": providerId,
            "peripheral": peripheral.name ?? "unknown",
            "error": error?.localizedDescription ?? "none"
        ])
        
        delegate?.badgeReaderDidDisconnect(self)
        
        // Attempt reconnection if unexpected disconnect
        if error != nil {
            scheduleReconnect()
        }
    }
}

// MARK: - CBPeripheralDelegate

extension BLEBadgeReaderProvider: CBPeripheralDelegate {
    
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil else {
            AuditLogger.shared.log(event: .badgeReaderProviderError, metadata: [
                "provider": providerId,
                "error": "service_discovery_failed"
            ])
            return
        }
        
        // `services` can also hold services found earlier, so it is filtered here.
        peripheral.services?.filter { $0.uuid == serviceUUID }.forEach { service in
            peripheral.discoverCharacteristics([characteristicUUID], for: service)
        }
    }
    
    func peripheral(_ peripheral: CBPeripheral,
                    didDiscoverCharacteristicsFor service: CBService,
                    error: Error?) {
        
        guard error == nil else {
            AuditLogger.shared.log(event: .badgeReaderProviderError, metadata: [
                "provider": providerId,
                "error": "characteristic_discovery_failed"
            ])
            return
        }
        
        guard service.uuid == serviceUUID else { return }
        
        service.characteristics?.filter { $0.uuid == characteristicUUID }.forEach { characteristic in
            // Store discovered characteristic
            discoveredCharacteristics[characteristic.uuid] = characteristic
            
            // Subscribe to notify characteristics
            if characteristic.properties.contains(.notify) {
                peripheral.setNotifyValue(true, for: characteristic)
            }
            
            // Read value if readable
            if characteristic.properties.contains(.read) {
                peripheral.readValue(for: characteristic)
            }
        }
    }
    
    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateValueFor characteristic: CBCharacteristic,
                    error: Error?) {
        
        guard error == nil,
              characteristic.uuid == characteristicUUID,
              characteristic.service?.uuid == serviceUUID,
              let data = characteristic.value else {
            return
        }
        
        handleBadgePayload(data)
    }
    
    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        
        if let error = error {
            AuditLogger.shared.log(event: .badgeReaderProviderError, metadata: [
                "provider": providerId,
                "error": "notification_setup_failed",
                "characteristic": characteristic.uuid.uuidString
            ])
        }
    }
}

// MARK: - Telemetry

extension BLEBadgeReaderProvider {
    
    /// Get current telemetry data
    func getTelemetry() -> [String: Any] {
        return [
            "providerId": providerId,
            "connectionState": String(describing: connectionState),
            "lastRSSI": lastRSSI,
            "lastScanAt": lastScanAt?.timeIntervalSince1970 ?? 0,
            "reconnectAttempts": reconnectAttempts,
            "connectedPeripheral": connectedPeripheral?.name ?? "none"
        ]
    }
}
#endif
