// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OmpClient",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "OmpClient", targets: ["OmpClient"]),
        .executable(name: "omp-bot", targets: ["OmpBot"])
    ],
    targets: [
        .target(name: "OmpClient"),
        .executableTarget(name: "OmpBot", dependencies: ["OmpClient"], path: "UI")
    ]
)
