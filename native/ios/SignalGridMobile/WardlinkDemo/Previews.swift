import SwiftUI

#Preview("Wardlink host app") {
    WardlinkView(model: WardlinkModel())
}

#Preview("Wardlink host app, dark") {
    WardlinkView(model: WardlinkModel())
        .preferredColorScheme(.dark)
}
