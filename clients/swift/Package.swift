// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OmpClient",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "OmpClient", targets: ["OmpClient"]),
        .executable(name: "catboy", targets: ["Catboy"])
    ],
    targets: [
        .target(name: "OmpClient"),
        .executableTarget(name: "Catboy", dependencies: ["OmpClient"], path: "UI")
    ]
)
