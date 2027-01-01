import UIKit

/// A bar needs a preferred height as well as a floor, or it can absorb the page.
enum CompactBarLayout {
    static func heightConstraints(for bar: UIView, minimum: CGFloat) -> [NSLayoutConstraint] {
        let preferred = bar.heightAnchor.constraint(equalToConstant: minimum)
        // Content's compression resistance wins, so larger text can grow the bar.
        preferred.priority = .defaultLow
        return [bar.heightAnchor.constraint(greaterThanOrEqualToConstant: minimum), preferred]
    }
}
