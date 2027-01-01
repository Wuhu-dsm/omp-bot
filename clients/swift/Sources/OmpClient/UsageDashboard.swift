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

    public struct Limit: Decodable, Equatable, Sendable {
        public let label, unit: String
        public let status: String?
        public let used, remaining, limit, usedFraction, remainingFraction: Double?
        public let durationMs, resetAt: Int?
    }

    public struct ResetCredits: Decodable, Equatable, Sendable {
        public let bankedCount, redeemableCount: Int
        public let expiresAt: Int?
    }

    public struct Quota: Decodable, Equatable, Sendable {
        public let provider: String
        public let fetchedAt: Int
        public let limits: [Limit]
        public let resetCredits: ResetCredits?
    }

    public struct AccountQuota: Decodable, Equatable, Identifiable, Sendable {
        public let provider, account: String
        public let report: Quota?
        public var id: String { provider + ":" + account }
    }

    public struct Account: Decodable, Equatable, Sendable {
        public let provider, id: String
        public let priority, reservePct, reclaimAbovePct: Double?
        public let expiresAt: Int?
    }

    public struct Policy: Decodable, Equatable, Sendable {
        public let defaultReservePct: Double
        public let accounts: [Account]
    }

    public struct Attribution: Decodable, Equatable, Sendable {
        public let provider, account, model: String
        public let requests: Int
        public let tokens: Int?
        public let input, output, cacheRead, cacheWrite: Int?
        public let cost: Double?
    }

    public struct Budget: Decodable, Equatable, Sendable {
        public let model, unit: String
        public let limit, remaining: Int
        public let paused: Bool
    }

    public struct Details: Decodable, Equatable, Sendable {
        public let timeZone: String
        public let quota: Quota?
        public let accountQuotas: [AccountQuota]?
        public let policy: Policy?
        public let budgets: [Budget]?
        public let attribution: [Attribution]?
        public let advisors: [Model]?
    }

    public let details: Details?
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
        var params = ["refresh": refresh]
        if supportsUsageDetails { params["details"] = true }
        let result: UsageDashboard = try await call("usage.dashboard", params)
        guard supportsUsageDetails == (result.details != nil) else { throw ClientError.invalidFrame }
        return result
    }
}
