// swift-tools-version: 6.0
import PackageDescription

// Tests compile the actual AppModel sources, without launching SwiftUI or reading
// a real credential. The existing MobileCore package remains portable to Linux.
let package = Package(
    name: "SignalGridOperatorState",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "SignalGridMobileCore")],
    targets: [
        .target(
            name: "SignalGridOperatorState",
            dependencies: [.product(name: "SignalGridMobileCore", package: "SignalGridMobileCore")],
            path: "SignalGridOperator",
            exclude: ["Assets.xcassets", "Info.plist", "Components.swift", "DecisionDetailView.swift",
                      "DecisionsView.swift", "OverviewView.swift", "Previews.swift", "RootView.swift",
                      "SettingsView.swift", "SignalGridOperatorApp.swift", "SystemsView.swift",
                      "Theme.swift", "TrustLabView.swift"],
            sources: ["AppModel.swift", "KeychainStore.swift"]
        ),
        .testTarget(name: "SignalGridOperatorStateTests", dependencies: ["SignalGridOperatorState"]),
        .target(
            name: "WardlinkState",
            dependencies: [.product(name: "SignalGridMobileCore", package: "SignalGridMobileCore")],
            path: "WardlinkDemo",
            exclude: ["Assets.xcassets", "Info.plist", "Previews.swift", "WardlinkDemoApp.swift", "WardlinkView.swift"],
            sources: ["WardlinkModel.swift"]
        ),
        .testTarget(name: "WardlinkStateTests", dependencies: ["WardlinkState"])
    ]
)
