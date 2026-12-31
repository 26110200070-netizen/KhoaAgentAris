import SwiftUI

@main
struct KhoaAgentArisApp: App {
    var body: some Scene {
        WindowGroup {
            RootContainerView()
                .preferredColorScheme(.dark)
        }
    }
}

private struct RootContainerView: View {
    @State private var showSplash = true
    @State private var logoScale: CGFloat = 0.82
    @State private var logoOpacity: Double = 0.0
    @State private var splashOpacity: Double = 1.0

    var body: some View {
        ZStack {
            Color(red: 6.0 / 255.0, green: 7.0 / 255.0, blue: 10.0 / 255.0)
                .ignoresSafeArea()

            // Live Liquid Glass WebGL2 UI preloads immediately under the 2s splash
            LiquidGlassWebView()
                .ignoresSafeArea()

            if showSplash {
                SplashScreenView(logoScale: logoScale, logoOpacity: logoOpacity)
                    .opacity(splashOpacity)
                    .ignoresSafeArea()
                    .zIndex(10)
            }
        }
        .statusBarHidden(false)
        .task {
            withAnimation(.spring(response: 0.55, dampingFraction: 0.82)) {
                logoScale = 1.0
                logoOpacity = 1.0
            }
            // Hold centered logo for exact 2.0 seconds before entering app
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            withAnimation(.easeOut(duration: 0.28)) {
                splashOpacity = 0.0
            }
            try? await Task.sleep(nanoseconds: 300_000_000)
            showSplash = false
        }
    }
}

private struct SplashScreenView: View {
    let logoScale: CGFloat
    let logoOpacity: Double

    private var splashLogo: UIImage? {
        if let url = Bundle.main.url(forResource: "logo", withExtension: "png"),
           let data = try? Data(contentsOf: url),
           let img = UIImage(data: data) {
            return img
        }
        if let url = Bundle.main.url(forResource: "logo", withExtension: "png", subdirectory: "web"),
           let data = try? Data(contentsOf: url),
           let img = UIImage(data: data) {
            return img
        }
        return UIImage(named: "AppIcon")
    }

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [
                    Color(red: 5.0 / 255.0, green: 6.0 / 255.0, blue: 9.0 / 255.0),
                    Color(red: 8.0 / 255.0, green: 14.0 / 255.0, blue: 28.0 / 255.0),
                    Color(red: 11.0 / 255.0, green: 21.0 / 255.0, blue: 44.0 / 255.0)
                ],
                startPoint: .top,
                endPoint: .bottom
            )

            RadialGradient(
                colors: [
                    Color(red: 56.0 / 255.0, green: 189.0 / 255.0, blue: 248.0 / 255.0, opacity: 0.24),
                    Color(red: 99.0 / 255.0, green: 102.0 / 255.0, blue: 241.0 / 255.0, opacity: 0.08),
                    Color.clear
                ],
                center: .center,
                startRadius: 8,
                endRadius: 150
            )
            .frame(width: 280, height: 280)

            VStack(spacing: 16) {
                if let img = splashLogo {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 96, height: 96)
                        .shadow(color: Color.cyan.opacity(0.35), radius: 22, x: 0, y: 8)
                } else {
                    Image(systemName: "sparkles")
                        .font(.system(size: 56, weight: .semibold))
                        .foregroundStyle(.white)
                }

                Text("KhoaAgentAris")
                    .font(.system(size: 20, weight: .semibold, design: .rounded))
                    .foregroundStyle(.white.opacity(0.95))
            }
            .scaleEffect(logoScale)
            .opacity(logoOpacity)
        }
    }
}
