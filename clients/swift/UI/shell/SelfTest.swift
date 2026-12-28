import Darwin
import Foundation
import OmpClient

@MainActor
enum PackageSelfTest {
    private struct Ready: Decodable {
        let port: UInt16
        let file: String
        let workspace: String
    }

    private struct Observation: Decodable {
        let requests: Int
        let serverPids: [Int]
        let runnerPids: [Int]
        let challenge: String
        let stopped: Bool
    }

    static func run() async throws {
        guard CommandLine.arguments.dropFirst().elementsEqual(["--self-test"]) else { throw ClientError.unsafeProfile }
        let project = try ServiceLaunch.directory(FileManager.default.currentDirectoryPath)
        var template = Array("/private/tmp/omp-self-XXXXXX".utf8CString)
        let root = try template.withUnsafeMutableBufferPointer { bytes in
            guard let base = bytes.baseAddress, let path = mkdtemp(base) else { throw ClientError.unsafeProfile }
            return URL(fileURLWithPath: String(cString: path), isDirectory: true)
        }
        let proof: Data
        do {
            proof = try await exercise(root: root, workspace: project)
        } catch {
            try? FileManager.default.removeItem(at: root)
            throw error
        }
        try FileManager.default.removeItem(at: root)
        print(String(decoding: proof, as: UTF8.self))
    }

    private static func exercise(root: URL, workspace: URL) async throws -> Data {
        let model = try ServiceLaunch(root: root, workspace: workspace, mode: .browse).child(.selftest)
        var session = DesktopSession()
        let result: Run
        let answer: String
        let epochs: [Int]
        do {
            let ready = try model.read(Ready.self)
            guard ready.workspace == workspace.path else { throw ClientError.service("workspace_mismatch") }
            let launch = try ServiceLaunch(root: root, workspace: workspace, mode: .loopback(ready.port))
            try await launch.start()
            try await session.connect(root: root)
            guard let epoch = session.connectedEpoch, session.service?.configured == true,
                  session.service?.running == false, session.conversations.isEmpty
            else { throw ClientError.service("unexpected_initial_state") }
            guard let editor = session.connection,
                  let (suffix, ticket) = try await editor.predict(before: "Thank ", prefix: "yo"), suffix == "u"
            else { throw ClientError.service("missing_native_predictor") }
            try await editor.feedback(ticket, accepted: true)
            let request = UUID().uuidString
            let prompt = "读取 " + ready.file
            let accepted = try await session.submit(prompt, request: request)
            let first = try await approval(session, for: accepted, file: ready.file)
            session.disconnect()

            try await launch.start()
            session = DesktopSession()
            try await session.connect(root: root)
            guard let second = session.connectedEpoch, second == epoch, let connection = session.connection,
                  session.service?.running == true, session.conversations.map(\.id) == [accepted.id],
                  try await connection.lookup(request: request)?.id == accepted.id
            else { throw ClientError.service("reconnect_mismatch") }
            epochs = [epoch, second]
            try await session.select(accepted.conversation)
            let current = try await approval(session, for: accepted, file: ready.file)
            guard current.token != first.token, current.expires == first.expires else { throw ClientError.staleSelection }
            session.approvalVisible(current.token)
            try await wait(session) { session.canApprove }
            try await session.answer(.once, token: current.token)
            try await wait(session) { session.active?.state.inFlight == false }
            let runs = try await connection.runs(accepted.conversation)
            let items = try await connection.snapshot(accepted.conversation).items
            guard runs.count == 1, let run = runs.first, run.id == accepted.id, run.state == .completed,
                  items.filter({ $0.role == "user" }).map(\.text) == [prompt],
                  let last = items.last, last.role == "assistant"
            else { throw ClientError.service("invalid_result") }
            result = run
            answer = last.text
            guard try await session.stopService() == 0 else { throw ClientError.busy }
            session.disconnect()
        } catch {
            if !session.connected { try? await session.connect(root: root) }
            if let run = session.active, run.state.inFlight { try? await session.cancel(run.id) }
            _ = try? await session.stopService()
            session.disconnect()
            try? model.finish()
            throw error
        }
        try model.finish()
        let proof = try model.read(Observation.self)
        guard proof.requests == 2, proof.stopped, UUID(uuidString: proof.challenge) != nil,
              answer == "READ_" + proof.challenge else { throw ClientError.service("unexpected_answer") }
        return try JSONSerialization.data(withJSONObject: [
            "workspace": workspace.path, "requests": proof.requests,
            "serverPids": proof.serverPids, "runnerPids": proof.runnerPids, "epochs": epochs,
            "run": result.id, "state": result.state.rawValue, "challenge": proof.challenge,
            "answer": answer, "stopped": proof.stopped
        ], options: [.sortedKeys, .withoutEscapingSlashes])
    }

    private static func approval(_ session: DesktopSession, for run: Run, file: String) async throws -> Approval {
        try await wait(session) { session.approval != nil }
        guard let card = session.approval, card.id == run.id, card.conversation == run.conversation,
              card.description.contains(file) else { throw ClientError.service("unexpected_approval") }
        return card
    }

    private static func wait(_ session: DesktopSession, until done: () -> Bool) async throws {
        let deadline = ContinuousClock.now.advanced(by: .seconds(20))
        while !done() {
            guard session.connected else { throw ClientError.disconnected }
            guard let run = session.active, run.state.inFlight else { throw ClientError.service("unexpected_state") }
            guard .now < deadline else { throw ClientError.timeout }
            try await Task.sleep(for: .milliseconds(20))
        }
    }
}
