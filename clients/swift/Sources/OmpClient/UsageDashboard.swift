import Foundation

/// Local calendar dates use yyyy-MM-dd. Provider timestamps are Unix milliseconds.
public struct UsageDashboard: Decodable, Equatable, Sendable {
    public struct Window: Decodable, Equatable, Sendable {
        public let label: String
        public let windowTag, status, amount: String?
        public let fraction: Double?
        public let resetAt: Int?
    }

    public struct Provider: Decodable, Equatable, Sendable {
        public let provider, name: String
        public let windows: [Window]
    }

    public struct Day: Decodable, Equatable, Sendable {
        public let day: String
        public let level, requests: Int
        public let cost: Double
    }

    public struct Model: Decodable, Equatable, Sendable {
        public let provider, model: String
        public let requests, input, output, cacheRead, cacheWrite, total, missing: Int
        public let cost: Double
    }

    public let generatedAt: Int
    public let quotaStatus: String
    public let partial, priced: Bool
    public let providers: [Provider]
    public let days: [Day]
    public let busiest: Day?
    public let totalRequests, monthRequests, activeDays, longestStreak: Int
    public let totalCost, monthCost: Double
    public let models: [Model]
}

extension Connection {
    public func dashboard(refresh: Bool = false) async throws -> UsageDashboard {
        guard supportsDashboard else { throw ClientError.incompatible }
        return try await call("usage.dashboard", ["refresh": refresh])
    }
}
