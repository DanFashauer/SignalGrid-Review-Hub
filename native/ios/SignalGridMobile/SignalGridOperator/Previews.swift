import SwiftUI

#Preview("SignalGrid Operator") {
    RootView()
        .environment(AppModel())
        .preferredColorScheme(.dark)
}

#Preview("SignalGrid Operator, light") {
    RootView()
        .environment(AppModel())
        .preferredColorScheme(.light)
}
