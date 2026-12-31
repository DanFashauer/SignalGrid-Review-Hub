import XCTest

// In Xcode the source is compiled directly into the test bundle (see
// `EnterpriseShellTests` in ../project.yml), so there is no module to import. Under
// SwiftPM (../Package.swift) it is part of the EnterpriseShellPort library.
#if canImport(EnterpriseShellPort)
@testable import EnterpriseShellPort
#endif

/// The Bluetooth reader is built from `BLEBadgeReaderSettings` and from nothing else, so
/// "no settings value" is "no reader". The factory and the CoreBluetooth half need the
/// app and are not compiled here.
final class BLEBadgeReaderSettingsTests: XCTestCase {

    private let service = "12345678-1234-1234-1234-123456789ABC"
    private let characteristic = "12345678-1234-1234-1234-123456789ABD"

    private func reason(_ service: String?, _ characteristic: String?) -> String? {
        BLEBadgeReaderSettings.unavailableReason(serviceUUID: service, characteristicUUID: characteristic)
    }

    func testNoIDSetMeansNoReaderAndNamesBothSettings() throws {
        XCTAssertNil(BLEBadgeReaderSettings(serviceUUID: nil, characteristicUUID: nil))
        let text = try XCTUnwrap(reason(nil, nil))
        XCTAssertTrue(text.contains("badge_reader_service_uuid is not set"), text)
        XCTAssertTrue(text.contains("badge_reader_characteristic_uuid is not set"), text)
    }

    func testOneIDAloneMeansNoReaderAndNamesOnlyTheMissingOne() throws {
        XCTAssertNil(BLEBadgeReaderSettings(serviceUUID: service, characteristicUUID: nil))
        let noCharacteristic = try XCTUnwrap(reason(service, nil))
        XCTAssertTrue(noCharacteristic.contains("badge_reader_characteristic_uuid is not set"), noCharacteristic)
        XCTAssertFalse(noCharacteristic.contains("badge_reader_service_uuid"), noCharacteristic)

        XCTAssertNil(BLEBadgeReaderSettings(serviceUUID: "", characteristicUUID: characteristic))
        let noService = try XCTUnwrap(reason("", characteristic))
        XCTAssertTrue(noService.contains("badge_reader_service_uuid is not set"), noService)
        XCTAssertFalse(noService.contains("badge_reader_characteristic_uuid"), noService)
    }

    func testBothIDsAreKeptAsConfigured() throws {
        let settings = try XCTUnwrap(
            BLEBadgeReaderSettings(serviceUUID: service, characteristicUUID: characteristic))
        XCTAssertEqual(settings.serviceUUID, service)
        XCTAssertEqual(settings.characteristicUUID, characteristic)
        XCTAssertNil(reason(service, characteristic))
    }

    func testShortFormsAreAccepted() {
        XCTAssertNotNil(BLEBadgeReaderSettings(serviceUUID: "FFE0", characteristicUUID: "0000ffe1"))
        XCTAssertNil(reason("FFE0", "0000ffe1"))
    }

    /// Each of these would make `CBUUID(string:)` raise, or is not the ID that was meant.
    func testMalformedIDMeansNoReaderInEitherPosition() throws {
        let malformed = [
            " ", "FFE", "FFE00", "FFEG", "0xFFE0", "\u{FF11}0", "FFE0 ", service + " ",
            "12345678-1234-1234-1234-123456789ABG", "123456781234123412341234567890AB",
            "123456781234-1234-1234-123456789ABC-"
        ]
        for value in malformed {
            XCTAssertNil(BLEBadgeReaderSettings(serviceUUID: value, characteristicUUID: characteristic), value)
            XCTAssertNil(BLEBadgeReaderSettings(serviceUUID: service, characteristicUUID: value), value)
            let badService = try XCTUnwrap(reason(value, characteristic), value)
            XCTAssertTrue(badService.contains("badge_reader_service_uuid is not a valid UUID"), badService)
            let badCharacteristic = try XCTUnwrap(reason(service, value), value)
            XCTAssertTrue(badCharacteristic.contains("badge_reader_characteristic_uuid is not a valid UUID"), badCharacteristic)
        }
    }
}
