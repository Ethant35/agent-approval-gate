// Author: Ethan. Independent AX/window responsiveness probe for one process.
// Usage: axprobe <pid> <seconds> — prints one JSON line per second.
import AppKit
import ApplicationServices
import Foundation

let args = CommandLine.arguments
if args.count == 2 && args[1] == "--trusted" { print(AXIsProcessTrusted()); exit(0) }
guard args.count == 3, let pid = Int32(args[1]), let seconds = Double(args[2]) else {
  FileHandle.standardError.write(Data("usage: axprobe <pid> <seconds> | --trusted\n".utf8)); exit(2)
}
let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 2.0)

func attr(_ e: AXUIElement, _ name: String) -> (AXError, CFTypeRef?) {
  var v: CFTypeRef?; let r = AXUIElementCopyAttributeValue(e, name as CFString, &v); return (r, v)
}
func walk(_ e: AXUIElement, depth: Int, count: inout Int, errors: inout [Int32: Int]) {
  if count >= 3000 || depth > 40 { return }
  count += 1
  let (r, v) = attr(e, kAXChildrenAttribute)
  if r != .success { if r != .noValue && r != .attributeUnsupported { errors[r.rawValue, default: 0] += 1 }; return }
  for c in (v as? [AXUIElement]) ?? [] { walk(c, depth: depth + 1, count: &count, errors: &errors) }
}
let end = Date().addingTimeInterval(seconds)
while Date() < end {
  let t0 = Date()
  let (wr, wv) = attr(app, kAXWindowsAttribute)
  let windows = (wv as? [AXUIElement]) ?? []
  var titles: [String] = []
  for w in windows { titles.append((attr(w, kAXTitleAttribute).1 as? String) ?? "") }
  let tWindows = Date().timeIntervalSince(t0)
  var count = 0; var errors: [Int32: Int] = [:]
  let t1 = Date(); walk(app, depth: 0, count: &count, errors: &errors); let tWalk = Date().timeIntervalSince(t1)
  let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
  let ids = info.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid }.compactMap { $0[kCGWindowNumber as String] as? Int }
  var shot = -1.0; var shotOK = false
  if let id = ids.first {
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    let out = NSTemporaryDirectory() + "axprobe-\(pid).png"
    p.arguments = ["-x", "-o", "-l", String(id), out]
    let t2 = Date(); try? p.run(); p.waitUntilExit(); shot = Date().timeIntervalSince(t2)
    shotOK = p.terminationStatus == 0 && FileManager.default.fileExists(atPath: out)
    try? FileManager.default.removeItem(atPath: out)
  }
  let row: [String: Any] = [
    "t": ISO8601DateFormatter().string(from: t0), "windowsErr": wr.rawValue, "windows": titles,
    "windowsSec": tWindows, "elements": count, "walkSec": tWalk,
    "walkErrors": errors.map { "\($0.key):\($0.value)" }, "cgWindows": ids.count,
    "shotSec": shot, "shotOK": shotOK,
  ]
  print(String(data: try! JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]), encoding: .utf8)!)
  fflush(stdout)
  let rest = 1.0 - Date().timeIntervalSince(t0); if rest > 0 { Thread.sleep(forTimeInterval: rest) }
}
