import XCTest
import UIKit
import WebKit
@testable import EnterpriseShell

/// Load the app's real controllers. No bar or body constraints are rebuilt here.
final class ScreenLayoutTests: XCTestCase {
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

    @MainActor
    private func matrix(_ check: (UIViewController, UIView) throws -> Void,
                        make: () -> UIViewController) throws {
        for display in displays {
            for category in categories {
                try XCTContext.runActivity(named: "\(display.name) / \(category.rawValue)") { _ in
                    let traits = UITraitCollection(traitsFrom: [
                        UITraitCollection(userInterfaceIdiom: display.idiom),
                        UITraitCollection(horizontalSizeClass: display.idiom == .pad ? .regular : .compact),
                        UITraitCollection(verticalSizeClass: .regular),
                        UITraitCollection(preferredContentSizeCategory: category),
                    ])
                    let window = UIWindow(frame: CGRect(origin: .zero, size: display.size))
                    let container = UIViewController()
                    window.rootViewController = container
                    window.isHidden = false
                    defer { window.isHidden = true; window.rootViewController = nil }
                    var screen: UIViewController!
                    traits.performAsCurrent { screen = make() }
                    container.addChild(screen)
                    container.setOverrideTraitCollection(traits, forChild: screen)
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
                    try check(screen, screen.view)
                    screen.willMove(toParent: nil)
                    screen.view.removeFromSuperview()
                    screen.removeFromParent()
                }
            }
        }
    }

    @MainActor
    private func descendants(_ view: UIView) -> [UIView] {
        [view] + view.subviews.flatMap { descendants($0) }
    }

    @MainActor
    private func label(_ text: String, in root: UIView) throws -> UILabel {
        try XCTUnwrap(descendants(root).compactMap { $0 as? UILabel }.first { $0.text == text }, text)
    }

    @MainActor
    private func button(_ text: String, in root: UIView) throws -> UIButton {
        try XCTUnwrap(descendants(root).compactMap { $0 as? UIButton }
            .first { $0.title(for: .normal) == text }, text)
    }

    @MainActor
    private func visible(_ view: UIView, in root: UIView, tappable: Bool = false,
                         file: StaticString = #filePath, line: UInt = #line) {
        let frame = view.convert(view.bounds, to: root)
        XCTAssertGreaterThan(frame.width, 0, file: file, line: line)
        XCTAssertGreaterThan(frame.height, 0, file: file, line: line)
        XCTAssertTrue(root.bounds.insetBy(dx: -0.5, dy: -0.5).contains(frame),
                      "Offscreen: \(frame), screen: \(root.bounds)", file: file, line: line)
        var ancestor: UIView? = view
        while let current = ancestor {
            XCTAssertFalse(current.isHidden, "Hidden ancestor", file: file, line: line)
            XCTAssertGreaterThan(current.alpha, 0.01, file: file, line: line)
            if current.clipsToBounds {
                XCTAssertTrue(current.bounds.insetBy(dx: -0.5, dy: -0.5)
                    .contains(view.convert(view.bounds, to: current)),
                    "Clipped by \(type(of: current))", file: file, line: line)
            }
            if current === root { break }
            ancestor = current.superview
        }
        if tappable {
            XCTAssertGreaterThanOrEqual(frame.height, 44, "Tap height", file: file, line: line)
            XCTAssertGreaterThanOrEqual(frame.width, 44, "Tap width", file: file, line: line)
            let hit = root.hitTest(CGPoint(x: frame.midX, y: frame.midY), with: nil)
            XCTAssertTrue(hit === view || hit?.isDescendant(of: view) == true,
                          "Control is covered", file: file, line: line)
            // Measure the effective target too: visual bounds alone would miss a
            // control that deliberately expands hit-testing beyond its artwork.
            for dx: CGFloat in [-21.5, 0, 21.5] {
                for dy: CGFloat in [-21.5, 0, 21.5] {
                    let point = CGPoint(x: frame.midX + dx, y: frame.midY + dy)
                    let target = root.hitTest(point, with: nil)
                    XCTAssertTrue(target === view || target?.isDescendant(of: view) == true,
                                  "44pt tap region misses control at \(point)", file: file, line: line)
                }
            }
        }
    }

    @MainActor
    private func unambiguousTopViews(_ root: UIView, file: StaticString = #filePath, line: UInt = #line) {
        for view in [root] + root.subviews where !view.isHidden {
            XCTAssertFalse(view.hasAmbiguousLayout, "Ambiguous \(type(of: view))", file: file, line: line)
        }
    }

    @MainActor
    func testWardlinkPatientAndOpenChartRemainVisible() throws {
        try matrix({ _, root in
            let patient = try self.label("Rivera, A.", in: root)
            let open = try self.button("Open chart", in: root)
            self.visible(patient, in: root)
            // Pending trust can disable the action; geometry must still be usable.
            let wasEnabled = open.isEnabled
            open.isEnabled = true
            self.visible(open, in: root, tappable: true)
            open.isEnabled = wasEnabled
            let patientFrame = patient.convert(patient.bounds, to: root)
            let openFrame = open.convert(open.bounds, to: root)
            XCTAssertLessThanOrEqual(patientFrame.maxY, openFrame.minY)
            self.visible(try self.button("Done", in: root), in: root, tappable: true)
            self.unambiguousTopViews(root)
        }, make: { HostAppViewController(config: HostAppViewController.clinical()) })
    }

    @MainActor
    func testBrowserPageAndExitRemainVisible() throws {
        try matrix({ _, root in
            let page = try XCTUnwrap(self.descendants(root).compactMap { $0 as? WKWebView }.first)
            self.visible(page, in: root)
            XCTAssertGreaterThan(page.bounds.height, 400, "Browser lost its page to the bar")
            let done = try self.button("Done", in: root)
            self.visible(done, in: root, tappable: true)
            XCTAssertLessThanOrEqual(done.convert(done.bounds, to: root).maxY,
                                     page.convert(page.bounds, to: root).minY)
            self.unambiguousTopViews(root)
        }, make: {
            // Hostless URL: no vendor, backend, or external network request.
            let app = EnterpriseApp(appId: "layout-fixture", bundleId: "fixture.layout",
                                    displayName: "Wardlink Chart", launchUrl: "about:blank", isDeepLink: false)
            return ManagedAppViewController(app: app, url: URL(string: "about:blank")!)
        })
    }
}
