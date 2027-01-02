#if SCREEN_LAYOUT_TESTS && targetEnvironment(simulator)
import XCTest
import UIKit
@testable import EnterpriseShell

/// Loads the shipped active-session screen and measures its "End Session" button.
/// The set-up is the small part of ScreenLayoutTests that a SwiftUI screen needs.
final class ActiveSessionLayoutTests: XCTestCase {
    private struct Display {
        let name: String
        let size: CGSize
        let idiom: UIUserInterfaceIdiom
    }
    private let displays = [
        Display(name: "small iPhone", size: CGSize(width: 375, height: 667), idiom: .phone),
        Display(name: "large iPhone", size: CGSize(width: 430, height: 932), idiom: .phone),
        Display(name: "iPad", size: CGSize(width: 768, height: 1024), idiom: .pad),
    ]
    private let categories: [UIContentSizeCategory] = [.large, .accessibilityExtraExtraExtraLarge]
    private let endSession = "activeSession.endSession"

    @MainActor
    private func matrix(_ check: (UIView) throws -> Void) throws {
        for display in displays {
            for category in categories {
                try XCTContext.runActivity(named: "\(display.name) / \(category.rawValue)") { _ in
                    let traits = UITraitCollection(traitsFrom: [
                        UITraitCollection(userInterfaceIdiom: display.idiom),
                        UITraitCollection(horizontalSizeClass: display.idiom == .pad ? .regular : .compact),
                        UITraitCollection(verticalSizeClass: .regular),
                        UITraitCollection(preferredContentSizeCategory: category),
                    ])
                    // SwiftUI needs a window in the app's own scene to be fully on screen.
                    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes
                        .compactMap { $0 as? UIWindowScene }.first)
                    let window = UIWindow(windowScene: scene)
                    window.frame = CGRect(origin: .zero, size: display.size)
                    let container = UIViewController()
                    window.rootViewController = container
                    window.isHidden = false
                    defer { window.isHidden = true; window.rootViewController = nil }
                    container.additionalSafeAreaInsets = UIEdgeInsets(
                        top: display.idiom == .phone ? 44 : 24, left: 0,
                        bottom: display.idiom == .phone ? 34 : 20, right: 0)
                    let screen = ActiveSessionView.hostingController()
                    container.addChild(screen)
                    container.setOverrideTraitCollection(traits, forChild: screen)
                    traits.performAsCurrent { screen.loadViewIfNeeded() }
                    screen.view.translatesAutoresizingMaskIntoConstraints = false
                    container.view.addSubview(screen.view)
                    NSLayoutConstraint.activate([
                        screen.view.topAnchor.constraint(equalTo: container.view.topAnchor),
                        screen.view.bottomAnchor.constraint(equalTo: container.view.bottomAnchor),
                        screen.view.leadingAnchor.constraint(equalTo: container.view.leadingAnchor),
                        screen.view.trailingAnchor.constraint(equalTo: container.view.trailingAnchor),
                    ])
                    screen.didMove(toParent: container)
                    window.layoutIfNeeded()
                    screen.view.layoutIfNeeded()
                    XCTAssertEqual(screen.view.bounds.width, display.size.width, accuracy: 0.5)
                    XCTAssertEqual(screen.view.bounds.height, display.size.height, accuracy: 0.5)
                    XCTAssertEqual(screen.traitCollection.preferredContentSizeCategory, category)
                    try check(screen.view)
                    screen.willMove(toParent: nil)
                    screen.view.removeFromSuperview()
                    screen.removeFromParent()
                }
            }
        }
    }

    /// Every accessibility element below `root`, through both ways UIKit hands them
    /// out (the array and the counted container) and through the subviews.
    @MainActor
    private func elements(below root: NSObject) -> [NSObject] {
        var found: [NSObject] = []
        var seen = Set<ObjectIdentifier>()
        var queue = [root]
        while let next = queue.popLast() {
            guard seen.insert(ObjectIdentifier(next)).inserted else { continue }
            found.append(next)
            queue += (next.accessibilityElements ?? []).compactMap { $0 as? NSObject }
            let count = next.accessibilityElementCount()
            if count != NSNotFound, count > 0 {
                queue += (0..<count).compactMap { next.accessibilityElement(at: $0) as? NSObject }
            }
            if let view = next as? UIView { queue += view.subviews }
        }
        return found
    }

    @MainActor
    private func identifier(of element: NSObject) -> String? {
        if let known = element as? UIAccessibilityIdentification { return known.accessibilityIdentifier }
        // SwiftUI's own element type does not have to declare the protocol.
        guard element.responds(to: #selector(getter: UIAccessibilityIdentification.accessibilityIdentifier))
        else { return nil }
        return element.value(forKey: "accessibilityIdentifier") as? String
    }

    /// The button's frame in `root`, as VoiceOver and a tap see it. Never nil quietly:
    /// without the element this throws, so the test cannot pass empty.
    @MainActor
    private func endSessionFrame(in root: UIView) throws -> CGRect {
        // SwiftUI may publish its elements a few run-loop turns after the layout.
        var all: [NSObject] = []
        var matches: [NSObject] = []
        for _ in 0..<20 {
            all = elements(below: root)
            matches = all.filter { identifier(of: $0) == endSession }
            if !matches.isEmpty { break }
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1))
        }
        let button = try XCTUnwrap(matches.first, "No element \(endSession) among \(all.count): "
            + all.map { "\(type(of: $0)) \(identifier(of: $0) ?? "-")" }.joined(separator: ", "))
        let window = try XCTUnwrap(root.window)
        return root.convert(button.accessibilityFrame, from: window.screen.coordinateSpace)
    }

    @MainActor
    func testEndSessionIsVisibleAndLargeEnoughToTap() throws {
        var checked = 0
        try matrix { root in
            let frame = try self.endSessionFrame(in: root)
            let safeArea = root.safeAreaLayoutGuide.layoutFrame
            XCTAssertLessThan(safeArea.height, root.bounds.height, "The safe area must be a real one")
            XCTAssertTrue(safeArea.insetBy(dx: -0.5, dy: -0.5).contains(frame),
                          "Outside the safe area: \(frame), safe area: \(safeArea)")
            XCTAssertGreaterThanOrEqual(frame.height, 44, "Tap height")
            XCTAssertGreaterThanOrEqual(frame.width, 44, "Tap width")
            checked += 1
        }
        XCTAssertEqual(checked, displays.count * categories.count)
    }
}
#endif
