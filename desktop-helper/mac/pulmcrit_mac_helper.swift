import Cocoa
import Carbon

// PulmCrit Scribe — macOS Menu Bar & Global Hotkey Helper
// Compile on macOS: swiftc pulmcrit_mac_helper.swift -framework Cocoa -framework Carbon -o PulmCritHelper
// Shortcuts: Cmd+Shift+D (Toggle Dictation), Cmd+Shift+V (Auto-Paste Consult), Cmd+Shift+O (Auto-Paste Orders)
// Requires macOS Accessibility permission for pasting (Cmd+V) into Epic/Cerner/other apps.

let serverUrl = ProcessInfo.processInfo.environment["PULMCRIT_URL"] ?? "http://127.0.0.1:3847"

func triggerAction(_ action: String) {
    if action == "toggle-dictation" {
        guard let url = URL(string: "\(serverUrl)/api/hotkey/trigger") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{\"action\":\"toggle-dictation\",\"source\":\"mac-menubar\"}".data(using: .utf8)
        URLSession.shared.dataTask(with: req).resume()
        return
    }

    let mode = (action == "paste-orders") ? "orders" : "note"
    guard let url = URL(string: "\(serverUrl)/api/ehr/latest?mode=\(mode)") else { return }
    URLSession.shared.dataTask(with: url) { data, _, _ in
        guard let data = data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let text = json["text"] as? String, !text.isEmpty else { return }

        DispatchQueue.main.async {
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(text, forType: .string)
            // Simulate Cmd+V into active EHR window
            let src = CGEventSource(stateID: .hidSystemState)
            let vDown = CGEvent(keyboardEventSource: src, virtualKey: 0x09, keyDown: true)
            let vUp = CGEvent(keyboardEventSource: src, virtualKey: 0x09, keyDown: false)
            vDown?.flags = .maskCommand
            vUp?.flags = .maskCommand
            vDown?.post(tap: .cghidEventTap)
            vUp?.post(tap: .cghidEventTap)
        }
    }.resume()
}

class AppDelegate: NSObject, NSApplicationDelegate {
    var statusItem: NSStatusItem!
    var hotKeyRefs: [EventHotKeyRef?] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "PulmCrit"

        let menu = NSMenu()
        menu.addItem(withTitle: "Toggle Dictation (Cmd+Shift+D)", action: #selector(onToggle), keyEquivalent: "")
        menu.addItem(withTitle: "Paste Consult to EHR (Cmd+Shift+V)", action: #selector(onPasteNote), keyEquivalent: "")
        menu.addItem(withTitle: "Paste Orders to EHR (Cmd+Shift+O)", action: #selector(onPasteOrders), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        statusItem.menu = menu

        registerHotKeys()
    }

    @objc func onToggle() { triggerAction("toggle-dictation") }
    @objc func onPasteNote() { triggerAction("paste-note") }
    @objc func onPasteOrders() { triggerAction("paste-orders") }

    func registerHotKeys() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var hkID = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &hkID)
            switch hkID.id {
            case 1: triggerAction("toggle-dictation")
            case 2: triggerAction("paste-note")
            case 3: triggerAction("paste-orders")
            default: break
            }
            return noErr
        }, 1, &spec, nil, nil)

        let modifiers = UInt32(cmdKey | shiftKey)
        let bindings: [(UInt32, UInt32)] = [
            (1, UInt32(kVK_ANSI_D)),
            (2, UInt32(kVK_ANSI_V)),
            (3, UInt32(kVK_ANSI_O))
        ]
        for (id, keyCode) in bindings {
            var ref: EventHotKeyRef?
            let hkID = EventHotKeyID(signature: OSType(0x50435254), id: id)
            RegisterEventHotKey(keyCode, modifiers, hkID, GetApplicationEventTarget(), 0, &ref)
            hotKeyRefs.append(ref)
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
