import AppKit
import UniformTypeIdentifiers
import WebKit

final class AtlasApplication: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private let document: URL
    private let engine: URL?
    private var previewProcess: Process?
    private var window: NSWindow?
    private var downloadActive = false

    init(document: URL, engine: URL?) {
        self.document = document.standardizedFileURL
        self.engine = engine
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "saveFile")
        if engine != nil { configuration.userContentController.add(self, name: "renderWorld") }
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1320, height: 890),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "WFC — World Player"
        window.minSize = NSSize(width: 620, height: 420)
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        self.window = window
        view.loadFileURL(document, allowingReadAccessTo: document.deletingLastPathComponent())
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let next = navigationAction.request.url
        if let next, next.isFileURL,
           URL(fileURLWithPath: next.path).standardizedFileURL == document {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        if previewProcess?.isRunning == true { previewProcess?.terminate() }
    }

    private func renderWorld(_ message: WKScriptMessage) {
        guard let engine, let view = message.webView,
              let payload = message.body as? [String: String],
              let mode = payload["mode"], !mode.isEmpty, mode.utf8.count <= 24,
              mode.utf8.allSatisfy({ (97...122).contains($0) }),
              let text = payload["seed"], let seed = UInt32(text),
              let request = payload["request"], UInt64(request) != nil else { return }

        func deliver(_ png: String, _ reference: String = "") {
            view.callAsyncJavaScript(
                "window.receiveWorldSheet(request, png, reference)",
                arguments: ["request": request, "png": png, "reference": reference],
                in: nil, in: .page, completionHandler: nil
            )
        }

        if previewProcess?.isRunning == true { previewProcess?.terminate() }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("wfc-scene-" + UUID().uuidString)
        let output = folder.appendingPathComponent("preview.png")
        let reference = folder.appendingPathComponent("world.json")
        let process = Process()
        process.executableURL = engine
        process.arguments = ["--mode", mode, "--seed", String(seed), "--w", "28", "--h", "16",
                             "--watch-sheet", output.path, "--atlas-source", reference.path]
        var environment = ProcessInfo.processInfo.environment
        environment["HOME"] = folder.path
        process.environment = environment
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { [weak self] finished in
            let bytes = finished.terminationStatus == 0 ? try? Data(contentsOf: output) : nil
            let source = bytes == nil ? nil : try? String(contentsOf: reference, encoding: .utf8)
            try? FileManager.default.removeItem(at: folder)
            DispatchQueue.main.async {
                guard self?.previewProcess === finished else { return }
                self?.previewProcess = nil
                deliver(bytes?.base64EncodedString() ?? "", source ?? "")
            }
        }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            try process.run()
            previewProcess = process
        } catch {
            try? FileManager.default.removeItem(at: folder)
            deliver("")
        }
    }

    func userContentController(
        _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
    ) {
        guard message.frameInfo.isMainFrame,
              let source = message.frameInfo.request.url, source.isFileURL,
              URL(fileURLWithPath: source.path).standardizedFileURL == document else { return }
        if message.name == "renderWorld" {
            renderWorld(message)
            return
        }
        guard !downloadActive, let window, let payload = message.body as? [String: String],
              let name = payload["name"], !name.isEmpty,
              name == URL(fileURLWithPath: name).lastPathComponent,
              let encoded = payload["data"], encoded.utf8.count <= 160_000_000,
              let bytes = Data(base64Encoded: encoded) else { return }
        downloadActive = true
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        if let type = UTType(filenameExtension: URL(fileURLWithPath: name).pathExtension) {
            panel.allowedContentTypes = [type]
        }
        panel.beginSheetModal(for: window) { [weak self] response in
            self?.downloadActive = false
            guard response == .OK, let destination = panel.url else { return }
            do {
                try bytes.write(to: destination, options: .atomic)
            } catch {
                NSAlert(error: error).beginSheetModal(for: window)
            }
        }
    }
}

guard (2...3).contains(CommandLine.arguments.count) else {
    fputs("usage: wfc-atlas PATH_TO_ATLAS_HTML [WFC_EXECUTABLE]\n", stderr)
    exit(2)
}
let html = URL(fileURLWithPath: CommandLine.arguments[1])
guard FileManager.default.isReadableFile(atPath: html.path) else {
    fputs("Atlas document is unavailable. Run make atlas first.\n", stderr)
    exit(1)
}
let application = NSApplication.shared
let engine = CommandLine.arguments.count == 3
    ? URL(fileURLWithPath: CommandLine.arguments[2]).standardizedFileURL : nil
let delegate = AtlasApplication(document: html, engine: engine)
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
