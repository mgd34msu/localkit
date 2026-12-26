// Presses "Allow" whenever Safari in the simulator asks whether a page may use the camera or the microphone. The Simulator
// shows the buttons of the phone to programs that help people use a Mac, so the terminal needs the right "Accessibility".
import Cocoa

func value(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var found: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &found) == .success ? found : nil
}
func pressAllow(_ element: AXUIElement, _ depth: Int = 0) -> Bool {
  let role = value(element, "AXRole") as? String
  if depth > 30 || role == "AXMenuBar" || role == "AXWebArea" { return false }
  if role == "AXButton", ["AXTitle", "AXDescription"].contains(where: { value(element, $0) as? String == "Allow" }) {
    return AXUIElementPerformAction(element, "AXPress" as CFString) == .success
  }
  return (value(element, "AXChildren") as? [AXUIElement] ?? []).contains { pressAllow($0, depth + 1) }
}
while true {
  if let simulator = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.iphonesimulator").first {
    _ = pressAllow(AXUIElementCreateApplication(simulator.processIdentifier))
  }
  Thread.sleep(forTimeInterval: 0.7)
}
