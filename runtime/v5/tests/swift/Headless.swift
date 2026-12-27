// Headless transport test only. The input comes from an isolated local fixture.
import Foundation
import Dispatch
#if os(macOS)
import Darwin
import CryptoKit
#elseif os(Windows)
import WinSDK
#endif

enum Failure: Error { case transport, frame, rpc, unexpected }
typealias Object = [String: Any]
func now() -> UInt64 { DispatchTime.now().uptimeNanoseconds }
func since(_ t: UInt64) -> Double { Double(now() - t) / 1_000_000 }

final class Pipe {
    #if os(macOS)
    private let fd: Int32
    init(_ path: String) throws {
        let s = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard s >= 0 else { throw Failure.transport }
        fd = s
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = path.utf8CString.map { UInt8(bitPattern: $0) }
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { throw Failure.transport }
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes) }
        let length = socklen_t(MemoryLayout<sockaddr_un>.size)
        addr.sun_len = UInt8(length)
        let result = withUnsafePointer(to: &addr) { p in
            p.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(s, $0, length) }
        }
        guard result == 0 else { throw Failure.transport }
    }
    deinit { Darwin.close(fd) }
    func transfer(_ buffer: UnsafeMutableRawPointer, _ count: Int, _ sending: Bool) throws -> Int {
        while true {
            let n = sending ? Darwin.write(fd, buffer, count) : Darwin.read(fd, buffer, count)
            if n < 0 && errno == EINTR { continue }
            guard n > 0 else { throw Failure.transport }
            return n
        }
    }
    #elseif os(Windows)
    private let handle: HANDLE
    init(_ path: String) throws {
        guard let h = path.withCString(encodedAs: UTF16.self, {
            CreateFileW($0, DWORD(GENERIC_READ) | DWORD(GENERIC_WRITE), 0, nil, DWORD(OPEN_EXISTING), 0, nil)
        }), h != INVALID_HANDLE_VALUE else { throw Failure.transport }
        handle = h
    }
    deinit { CloseHandle(handle) }
    func transfer(_ buffer: UnsafeMutableRawPointer, _ count: Int, _ sending: Bool) throws -> Int {
        var n: DWORD = 0
        let success = sending ? WriteFile(handle, buffer, DWORD(count), &n, nil)
                              : ReadFile(handle, buffer, DWORD(count), &n, nil)
        guard success, n > 0 else { throw Failure.transport }
        return Int(n)
    }
    #endif

    private var rest = Data()
    private var input = [UInt8](repeating: 0, count: 65536)
    func send(_ request: Object) throws {
        var b = try JSONSerialization.data(withJSONObject: request)
        b.append(10)
        try b.withUnsafeMutableBytes { (p: UnsafeMutableRawBufferPointer) in
            var i = 0
            while i < p.count {
                i += try transfer(p.baseAddress!.advanced(by: i), p.count - i, true)
            }
        }
    }
    func receive() throws -> Object {
        var scanned = 0
        while true {
            if let end = rest[(rest.startIndex + scanned)...].firstIndex(of: 10) {
                let data = rest[..<end]
                rest.removeSubrange(...end)
                guard data.count <= 524288, let row = try JSONSerialization.jsonObject(with: data) as? Object
                else { throw Failure.frame }
                return row
            }
            scanned = rest.count
            guard scanned <= 524288 else { throw Failure.frame }
            let n = try input.withUnsafeMutableBytes { p in try transfer(p.baseAddress!, p.count, false) }
            rest.append(contentsOf: input[..<n])
        }
    }
}

final class Client {
    let pipe: Pipe
    var seq = 0
    init(_ address: String) throws { pipe = try Pipe(address) }

    func rpc(_ method: String, _ params: Object = [:]) throws -> Any {
        seq += 1
        try pipe.send(["jsonrpc":"2.0", "method":method, "id":seq, "params":params])
        while true {
            let row = try pipe.receive()
            if row["method"] != nil { continue }
            guard row["id"] as? Int == seq, let result = row["result"] else { throw Failure.rpc }
            return result
        }
    }

    func ask(_ name: String, _ tag: String, leaveAtFirst: Bool = false) throws -> Object {
        let start = now()
        let res = try rpc("runs.submit", ["request":UUID().uuidString, "conversation":name, "text":tag])
        guard let task = res as? Object, let id = task["id"] as? String else { throw Failure.rpc }
        let ack = since(start)
        var first: Double?
        var text = ""
        while true {
            let row = try pipe.receive()
            guard let p = row["params"] as? Object, p["id"] as? String == id else { continue }
            if row["method"] as? String == "message.delta" {
                if first == nil { first = since(start) }
                if leaveAtFirst { return ["id":id] }
                text += p["text"] as? String ?? ""
            } else if row["method"] as? String == "approval.request" {
                guard tag == "V5_READ6", let request = row["id"] as? String,
                      let prompt = p["description"] as? String, prompt.contains("note.txt")
                else { throw Failure.unexpected }
                // This headless client never grants a tool permission.
                Thread.sleep(forTimeInterval: 0.53)
                try pipe.send(["jsonrpc":"2.0", "id":request, "result":["decision":"deny"]])
            } else if row["method"] as? String == "run.changed" {
                let state = p["state"] as? String
                if state == "completed" {
                    guard let delta = first, text.contains("FINISH_" + tag) else { throw Failure.unexpected }
                    return ["ack":ack, "first":delta, "done":since(start)]
                }
                guard state == "preparing" || state == "running" || state == "waiting" else { throw Failure.unexpected }
            }
        }
    }

    // Use the product wire for pagination and chunk reassembly, including split UTF-8 sequences.
    private func collect(_ method: String, _ params: Object) throws -> [Object] {
        var rows: [Object] = []
        var properties = params
        properties["limit"] = 2
        var cursors = Set<String>()
        while true {
            guard let page = try rpc(method, properties) as? Object,
                  let items = page["items"] as? [Object] else { throw Failure.rpc }
            if method == "sessions.history" { rows.insert(contentsOf: items, at: 0) }
            else { rows.append(contentsOf: items) }
            guard let cursor = page["next"] as? String else {
                guard page["next"] is NSNull else { throw Failure.unexpected }
                return rows
            }
            guard !items.isEmpty, cursors.insert(cursor).inserted else { throw Failure.unexpected }
            properties["cursor"] = cursor
        }
    }

    private func bytes(_ row: Object, _ index: Int? = nil) throws -> (Data, String) {
        guard let name = row["conversation"] as? String, let id = row["id"] as? String,
              let version = row["version"] as? String else { throw Failure.rpc }
        var params: Object = ["conversation":name, "id":id, "version":version]
        if let index { params["index"] = index }
        var data = Data()
        var hash: String?
        var total: Int?
        while true {
            params["offset"] = data.count
            let method = index == nil ? "sessions.detail" : "attachments.read"
            guard let chunk = try rpc(method, params) as? Object,
                  chunk["offset"] as? Int == data.count,
                  let digest = chunk["sha256"] as? String, let size = chunk["total"] as? Int,
                  size <= 32 * 1024 * 1024, let raw = chunk["data"] as? String,
                  let block = Data(base64Encoded:raw), !block.isEmpty, block.count <= 131072
            else { throw Failure.frame }
            if hash == nil { hash = digest; total = size }
            guard hash == digest, total == size else { throw Failure.unexpected }
            data.append(block)
            if chunk["next"] is NSNull {
                guard data.count == size else { throw Failure.frame }
                #if os(macOS)
                let actual = SHA256.hash(data:data).map { String(format:"%02x", $0) }.joined()
                guard actual == digest else { throw Failure.unexpected }
                #endif
                return (data, digest)
            }
            guard chunk["next"] as? Int == data.count, data.count < size else { throw Failure.frame }
        }
    }

    func inspect() throws -> Object {
        let rows = try collect("sessions.history", ["conversation":"compact"])
        let hits = try collect("sessions.search", ["query":"needleprobe"])
        let rich = try collect("sessions.history", ["conversation":"rich"])
        let spill = try collect("sessions.search", ["query":"FINAL_SPILL_CONTENT"])
        guard let tool = rich.first(where: { $0["role"] as? String == "toolResult" }),
              let media = rich.first(where: { ($0["text"] as? String)?.contains("ATTACHED_MARK") == true }),
              let file = spill.first, spill.count == 1 else { throw Failure.unexpected }
        let (record, digest) = try bytes(tool)
        guard tool["sha256"] as? String == digest,
              let message = try JSONSerialization.jsonObject(with:record) as? Object,
              let text = message["text"] as? String, text.hasSuffix("_END_4") else { throw Failure.unexpected }
        let attachments = try [0, 1, 2].map { try bytes(media, $0).1 }
        return ["ids":rows.compactMap { $0["id"] as? String }, "hits":hits.count,
                "attachments":attachments, "spill":try bytes(file, 0).1,
                "toolTextBytes":text.utf8.count]
    }

    // Exercise an explicit recovery decision only for this isolated synthetic input.
    func retryFixture() throws -> Object {
        guard let rows = try rpc("runs.list", ["conversation":"recovery"]) as? [Object],
              rows.count == 1, let task = rows.first, task["state"] as? String == "uncertain",
              let id = task["id"] as? String, task["input"] == nil,
              let review = try rpc("runs.review", ["id":id]) as? Object,
              review["input"] as? String == "V5_HOLD112",
              review["conversation"] as? String == "recovery",
              review["hasCompletionEvidence"] as? Bool == false,
              review["canRetry"] as? Bool == true,
              review["replayMayRepeatEffects"] as? Bool == true,
              let token = review["token"] as? String else { throw Failure.unexpected }
        let decision: Object = ["id":id, "token":token, "request":UUID().uuidString,
                                "action":"retry", "acceptReplayRisk":true]
        for duplicate in [false, true] {
            guard let ack = try rpc("runs.resolve", decision) as? Object,
                  ack["id"] as? String == id, ack["action"] as? String == "retry",
                  ack["duplicate"] as? Bool == duplicate else { throw Failure.unexpected }
        }
        return ["id":id, "repeatedDecision":true]
    }

    func archive(_ n: Int) throws -> [Double] {
        var times: [Double] = []
        let body = String(repeating: "本机历史记录 ",count:15)
        for _ in 0...100 {
            let start = now()
            let page = try rpc("sessions.snapshot", ["conversation":"archive" + String(n)])
            times.append(since(start))
            guard let p = page as? Object, let items = p["items"] as? [Object],
                  items.count == 50 else { throw Failure.unexpected }
            for (i,item) in items.enumerated() {
                let prefix = "line-" + String(n) + "-" + String(n-50+i) + " "
                guard item["text"] as? String == prefix + body else { throw Failure.unexpected }
            }
        }
        return times
    }

    func browse(_ count: Int) throws -> [Double] {
        var times: [Double] = []
        for i in 0..<count {
            let a = i % 2 == 0
            let t = now()
            let page = try rpc("sessions.snapshot", ["conversation": a ? "a" : "b"])
            let elapsed = since(t)
            guard let p = page as? Object, let items = p["items"] as? [Object],
                  let value = items.last?["text"] as? String,
                  value.contains(a ? "FINISH_V5_ALPHA" : "FINISH_V5_BETA") else { throw Failure.unexpected }
            times.append(elapsed)
        }
        return times
    }
}

func emit(_ o: Object) throws {
    var data = try JSONSerialization.data(withJSONObject: o)
    data.append(10)
    FileHandle.standardOutput.write(data)
}

do {
    let t = now()
    let conn = try Client(CommandLine.arguments[1])
    let token = try String(contentsOfFile: CommandLine.arguments[2], encoding: .utf8)
    _ = try conn.rpc("hello", ["version":1,"token":token])
    let list = try conn.rpc("sessions.list")
    guard let rows = list as? [Object] else { throw Failure.rpc }
    try emit(["ready":since(t), "rows":rows.count])
    while let line = readLine() {
        switch line {
        case "inspect": try emit(try conn.inspect())
        case "interrupt":
            try emit(try conn.ask("recovery", "V5_HOLD112", leaveAtFirst:true))
            exit(0)
        case "retryFixture": try emit(try conn.retryFixture())
        case "restored":
            guard let page = try conn.rpc("sessions.snapshot", ["conversation":"recovery"]) as? Object,
                  let items = page["items"] as? [Object], items.count == 2,
                  items[0]["text"] as? String == "V5_HOLD112",
                  items[1]["text"] as? String == "REPLY_V5_HOLD112 FINISH_V5_HOLD112"
                  else { throw Failure.unexpected }
            try emit(["messages":items.count])
        case "ask":
            let a = try conn.ask("a", "V5_ALPHA")
            let b = try conn.ask("b", "V5_BETA")
            try emit(["a":a, "b":b])
        case "read": try emit(["ms":try conn.browse(500)])
        case "archive", "largest":
            var samples: Object = [:]
            let order = line == "largest" ? [10000,1000,100] : [100,1000,10000]
            for n in order { samples[String(n)] = try conn.archive(n) }
            try emit(samples)
        case "resume": try emit(try conn.ask("a","V5_MORE"))
        case "deny": try emit(try conn.ask("tool","V5_READ6"))
        case "leave":
            try emit(try conn.ask("x","V5_HOLD99",leaveAtFirst:true))
            exit(0)
        default: throw Failure.unexpected
        }
    }
} catch {
    exit(2)
}
