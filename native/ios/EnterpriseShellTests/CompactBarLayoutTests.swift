// SwiftPM scans this directory for the logic suite; layout runs in its Xcode bundle.
#if canImport(UIKit) && !SWIFT_PACKAGE
import XCTest
import UIKit

final class CompactBarLayoutTests: XCTestCase {
    @MainActor
    private func layout(minimums: [CGFloat], category: UIContentSizeCategory) -> [CGFloat] {
        let page = UIView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var previousBottom = page.topAnchor
        var bars: [UIView] = []
        for minimum in minimums {
            let bar = UIView()
            bar.translatesAutoresizingMaskIntoConstraints = false
            page.addSubview(bar)
            let label = UILabel()
            label.text = "Wardlink Chart"
            label.numberOfLines = 0
            label.font = UIFont.preferredFont(forTextStyle: .headline,
                compatibleWith: UITraitCollection(preferredContentSizeCategory: category))
            label.translatesAutoresizingMaskIntoConstraints = false
            bar.addSubview(label)
            NSLayoutConstraint.activate(CompactBarLayout.heightConstraints(for: bar, minimum: minimum) + [
                bar.topAnchor.constraint(equalTo: previousBottom),
                bar.leadingAnchor.constraint(equalTo: page.leadingAnchor),
                bar.trailingAnchor.constraint(equalTo: page.trailingAnchor),
                label.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
                label.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
                label.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
                label.topAnchor.constraint(greaterThanOrEqualTo: bar.topAnchor, constant: 6),
                label.bottomAnchor.constraint(lessThanOrEqualTo: bar.bottomAnchor, constant: -6),
            ])
            bars.append(bar)
            previousBottom = bar.bottomAnchor
        }
        // Like UIScrollView and WKWebView, the page has no intrinsic height.
        let content = UIView()
        content.translatesAutoresizingMaskIntoConstraints = false
        page.addSubview(content)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: previousBottom),
            content.leadingAnchor.constraint(equalTo: page.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: page.trailingAnchor),
            content.bottomAnchor.constraint(equalTo: page.bottomAnchor),
        ])
        page.layoutIfNeeded()
        return bars.map { $0.bounds.height } + [content.bounds.height]
    }

    @MainActor
    func testBrowserBarLeavesRoomForPage() {
        let heights = layout(minimums: [48], category: .large)
        XCTAssertEqual(heights[0], 48, accuracy: 0.5)
        XCTAssertEqual(heights[1], 826, accuracy: 0.5)
    }

    @MainActor
    func testHostBarsLeaveRoomForPatientAndAction() {
        let heights = layout(minimums: [48, 52], category: .large)
        XCTAssertEqual(heights[0], 48, accuracy: 0.5)
        XCTAssertEqual(heights[1], 52, accuracy: 0.5)
        XCTAssertEqual(heights[2], 774, accuracy: 0.5)
    }

    @MainActor
    func testLargestTextCanGrowBarsWithoutConsumingPage() {
        let heights = layout(minimums: [48, 52], category: .accessibilityExtraExtraExtraLarge)
        XCTAssertGreaterThan(heights[0], 48)
        XCTAssertGreaterThan(heights[1], 52)
        XCTAssertLessThan(heights[0], 150)
        XCTAssertLessThan(heights[1], 150)
        XCTAssertGreaterThan(heights[2], 574)
        XCTAssertEqual(heights.reduce(0, +), 874, accuracy: 0.5)
    }
}
#endif
