// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "KhoaAgentAris",
    platforms: [
        .iOS(.v16),
    ],
    products: [
        .library(
            name: "KhoaAgentAris",
            targets: ["KhoaAgentAris"]
        ),
    ],
    targets: [
        .target(
            name: "KhoaAgentAris",
            path: "Sources/KhoaAgentAris",
            exclude: ["Info.plist"],
            resources: [
                .copy("Resources/web"),
                .process("Resources/logo.png"),
                .process("Resources/Assets.xcassets"),
            ]
        ),
    ]
)
