import AppKit
import UniformTypeIdentifiers
import WebKit

final class AtlasApplication: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private let document: URL
    private var window: NSWindow?
    private var downloadActive = false

    init(document: URL) {
        self.document = document.standardizedFileURL
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "saveFile")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1320, height: 890),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "WFC Atlas"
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

    func userContentController(
        _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
    ) {
        guard message.frameInfo.isMainFrame,
              let source = message.frameInfo.request.url, source.isFileURL,
              URL(fileURLWithPath: source.path).standardizedFileURL == document,
              !downloadActive, let window, let payload = message.body as? [String: String],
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

guard CommandLine.arguments.count == 2 else {
    fputs("usage: wfc-atlas PATH_TO_ATLAS_HTML\n", stderr)
    exit(2)
}
let html = URL(fileURLWithPath: CommandLine.arguments[1])
guard FileManager.default.isReadableFile(atPath: html.path) else {
    fputs("Atlas document is unavailable. Run make atlas first.\n", stderr)
    exit(1)
}
let application = NSApplication.shared
let delegate = AtlasApplication(document: html)
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
