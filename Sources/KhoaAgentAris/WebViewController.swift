import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WebKit

struct LiquidGlassWebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let schemeHandler = LocalBundleSchemeHandler()
        config.setURLSchemeHandler(schemeHandler, forURLScheme: "khoaaris")

        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "nativeFetch")
        contentController.add(context.coordinator, name: "haptic")
        contentController.add(context.coordinator, name: "projectFS")
        config.userContentController = contentController

        let webView = FullScreenWKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        let darkBg = UIColor(red: 6.0 / 255.0, green: 7.0 / 255.0, blue: 10.0 / 255.0, alpha: 1.0)
        webView.backgroundColor = darkBg
        webView.scrollView.backgroundColor = darkBg
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.onSafeAreaChange = { [weak coordinator = context.coordinator] insets in
            coordinator?.pushSafeAreaInsets(insets)
        }

        context.coordinator.webView = webView

        if let url = URL(string: "khoaaris://app/index.html") {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class FullScreenWKWebView: WKWebView {
        var onSafeAreaChange: ((UIEdgeInsets) -> Void)?
        private var lastInsets: UIEdgeInsets = .zero

        override func safeAreaInsetsDidChange() {
            super.safeAreaInsetsDidChange()
            reportSafeArea()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            reportSafeArea()
        }

        private func reportSafeArea() {
            let insets = window?.safeAreaInsets ?? safeAreaInsets
            if insets != lastInsets {
                lastInsets = insets
                onSafeAreaChange?(insets)
            }
        }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, URLSessionDataDelegate, UIDocumentPickerDelegate {
        weak var webView: WKWebView?
        private var urlSession: URLSession!
        private var tasksById: [String: URLSessionDataTask] = [:]
        private var idsByTask: [Int: String] = [:]
        private let lock = NSLock()

        // Active security-scoped project folders opened via iOS Files app
        private var activeFolders: [String: URL] = [:]
        private var pendingPickerReqId: String?

        private static let ignoredDirs: Set<String> = [
            ".git", "node_modules", ".next", ".build", "DerivedData", "dist", "build", "__pycache__", ".DS_Store", "Pods"
        ]

        override init() {
            super.init()
            let sessionConfig = URLSessionConfiguration.default
            sessionConfig.timeoutIntervalForRequest = 120
            sessionConfig.timeoutIntervalForResource = 300
            self.urlSession = URLSession(configuration: sessionConfig, delegate: self, delegateQueue: nil)
        }

        deinit {
            for (_, url) in activeFolders {
                url.stopAccessingSecurityScopedResource()
            }
        }

        func pushSafeAreaInsets(_ insets: UIEdgeInsets) {
            let js = "document.documentElement.style.setProperty('--safe-top', '\(Int(insets.top))px'); document.documentElement.style.setProperty('--safe-bottom', '\(Int(insets.bottom))px');"
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript(js, completionHandler: nil)
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            let insets = webView.window?.safeAreaInsets ?? webView.safeAreaInsets
            pushSafeAreaInsets(insets)
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            if message.name == "haptic" {
                guard let dict = message.body as? [String: Any],
                      let style = dict["style"] as? String else { return }
                DispatchQueue.main.async {
                    switch style {
                    case "medium":
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    case "heavy":
                        UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
                    case "success":
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    case "error":
                        UINotificationFeedbackGenerator().notificationOccurred(.error)
                    default:
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    }
                }
                return
            }

            if message.name == "projectFS" {
                handleProjectFS(message.body)
                return
            }

            if message.name == "nativeFetch" {
                guard let dict = message.body as? [String: Any],
                      let id = dict["id"] as? String,
                      let action = dict["action"] as? String else { return }

                if action == "abort" {
                    lock.lock()
                    let task = tasksById.removeValue(forKey: id)
                    if let task = task {
                        idsByTask.removeValue(forKey: task.taskIdentifier)
                    }
                    lock.unlock()
                    task?.cancel()
                    return
                }

                guard action == "fetch",
                      let urlString = dict["url"] as? String,
                      let url = URL(string: urlString) else {
                    emitFetchToJS(["id": id, "type": "error", "error": "URL API không hợp lệ"])
                    return
                }

                var request = URLRequest(url: url)
                request.httpMethod = (dict["method"] as? String) ?? "POST"
                if let headers = dict["headers"] as? [String: String] {
                    for (k, v) in headers {
                        request.setValue(v, forHTTPHeaderField: k)
                    }
                }
                if let bodyString = dict["body"] as? String {
                    request.httpBody = bodyString.data(using: .utf8)
                }

                let task = urlSession.dataTask(with: request)
                lock.lock()
                tasksById[id] = task
                idsByTask[task.taskIdentifier] = id
                lock.unlock()
                task.resume()
            }
        }

        // MARK: - Native iOS Files Folder Picker & Project FS

        private func handleProjectFS(_ body: Any) {
            guard let dict = body as? [String: Any],
                  let id = dict["id"] as? String,
                  let action = dict["action"] as? String else { return }

            switch action {
            case "pickFolder":
                DispatchQueue.main.async { [weak self] in
                    self?.presentFolderPicker(reqId: id)
                }

            case "restoreBookmark":
                guard let folderId = dict["folderId"] as? String,
                      let bookmarkB64 = dict["bookmark"] as? String,
                      let data = Data(base64Encoded: bookmarkB64) else {
                    emitFSToJS(["id": id, "ok": false, "error": "Bookmark không hợp lệ"])
                    return
                }
                var isStale = false
                do {
                    let url = try URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &isStale)
                    _ = url.startAccessingSecurityScopedResource()
                    activeFolders[folderId] = url
                    let files = listRelativeFiles(in: url)
                    emitFSToJS([
                        "id": id,
                        "ok": true,
                        "folderId": folderId,
                        "name": url.lastPathComponent,
                        "path": url.path,
                        "files": files
                    ])
                } catch {
                    emitFSToJS(["id": id, "ok": false, "error": error.localizedDescription])
                }

            case "listFiles":
                guard let folderId = dict["folderId"] as? String,
                      let root = activeFolders[folderId] else {
                    emitFSToJS(["id": id, "ok": false, "error": "Thư mục chưa được mở. Hãy chọn lại thư mục trên iPhone."])
                    return
                }
                let files = listRelativeFiles(in: root)
                emitFSToJS(["id": id, "ok": true, "files": files])

            case "readFile":
                guard let folderId = dict["folderId"] as? String,
                      let relPath = dict["path"] as? String,
                      let root = activeFolders[folderId] else {
                    emitFSToJS(["id": id, "ok": false, "error": "Thư mục dự án chưa sẵn sàng"])
                    return
                }
                guard let target = safeResolve(root: root, relative: relPath) else {
                    emitFSToJS(["id": id, "ok": false, "error": "Đường dẫn không hợp lệ"])
                    return
                }
                do {
                    let data = try Data(contentsOf: target)
                    let maxBytes = 120_000
                    let clipped = data.count > maxBytes ? data.prefix(maxBytes) : data
                    let content = String(decoding: clipped, as: UTF8.self)
                    emitFSToJS([
                        "id": id,
                        "ok": true,
                        "path": relPath,
                        "content": content,
                        "truncated": data.count > maxBytes
                    ])
                } catch {
                    emitFSToJS(["id": id, "ok": false, "error": error.localizedDescription])
                }

            case "writeFile":
                guard let folderId = dict["folderId"] as? String,
                      let relPath = dict["path"] as? String,
                      let content = dict["content"] as? String,
                      let root = activeFolders[folderId] else {
                    emitFSToJS(["id": id, "ok": false, "error": "Thư mục dự án chưa sẵn sàng"])
                    return
                }
                guard let target = safeResolve(root: root, relative: relPath) else {
                    emitFSToJS(["id": id, "ok": false, "error": "Đường dẫn không hợp lệ"])
                    return
                }
                do {
                    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try content.write(to: target, atomically: true, encoding: .utf8)
                    let files = listRelativeFiles(in: root)
                    emitFSToJS(["id": id, "ok": true, "path": relPath, "files": files])
                } catch {
                    emitFSToJS(["id": id, "ok": false, "error": error.localizedDescription])
                }

            default:
                emitFSToJS(["id": id, "ok": false, "error": "Lệnh không được hỗ trợ"])
            }
        }

        private func presentFolderPicker(reqId: String) {
            guard pendingPickerReqId == nil else {
                emitFSToJS(["id": reqId, "ok": false, "error": "Trình chọn thư mục đang mở"])
                return
            }
            guard let window = webView?.window, var presenter = window.rootViewController else {
                emitFSToJS(["id": reqId, "ok": false, "error": "Không mở được trình chọn thư mục iOS"])
                return
            }
            while let presented = presenter.presentedViewController {
                presenter = presented
            }
            guard presenter.viewIfLoaded?.window === window, !presenter.isBeingDismissed else {
                emitFSToJS(["id": reqId, "ok": false, "error": "Hãy thử mở trình chọn thư mục lại"])
                return
            }

            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            picker.shouldShowFileExtensions = true
            pendingPickerReqId = reqId
            presenter.present(picker, animated: true)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            guard let reqId = pendingPickerReqId else { return }
            pendingPickerReqId = nil
            emitFSToJS(["id": reqId, "ok": false, "cancelled": true])
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let reqId = pendingPickerReqId else { return }
            pendingPickerReqId = nil
            guard let url = urls.first else {
                emitFSToJS(["id": reqId, "ok": false, "cancelled": true])
                return
            }
            guard url.startAccessingSecurityScopedResource() else {
                emitFSToJS(["id": reqId, "ok": false, "error": "iOS không cấp quyền truy cập thư mục này"])
                return
            }
            let folderId = "ios_dir_\(UUID().uuidString)"
            activeFolders[folderId] = url
            let bookmarkB64 = (try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil))?.base64EncodedString() ?? ""
            let files = listRelativeFiles(in: url)
            emitFSToJS([
                "id": reqId,
                "ok": true,
                "folderId": folderId,
                "name": url.lastPathComponent,
                "path": url.path,
                "bookmark": bookmarkB64,
                "files": files
            ])
        }

        private func safeResolve(root: URL, relative: String) -> URL? {
            let cleaned = relative.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if cleaned.isEmpty || cleaned.contains("..") { return nil }
            let target = root.appendingPathComponent(cleaned).standardizedFileURL
            let stdRoot = root.standardizedFileURL
            guard target.path.hasPrefix(stdRoot.path) else { return nil }
            return target
        }

        private func listRelativeFiles(in root: URL, limit: Int = 250) -> [String] {
            var results: [String] = []
            let fm = FileManager.default
            guard let enumerator = fm.enumerator(
                at: root,
                includingPropertiesForKeys: [.isDirectoryKey],
                options: [.skipsPackageDescendants]
            ) else { return results }

            let rootPath = root.standardizedFileURL.path
            for case let fileURL as URL in enumerator {
                let name = fileURL.lastPathComponent
                if Self.ignoredDirs.contains(name) {
                    enumerator.skipDescendants()
                    continue
                }
                let isDir = (try? fileURL.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                if isDir { continue }
                let full = fileURL.standardizedFileURL.path
                if full.hasPrefix(rootPath) {
                    var rel = String(full.dropFirst(rootPath.count))
                    if rel.hasPrefix("/") { rel.removeFirst() }
                    if !rel.isEmpty {
                        results.append(rel)
                        if results.count >= limit { break }
                    }
                }
            }
            return results.sorted()
        }

        // MARK: - Native Streaming URLSession

        func urlSession(
            _ session: URLSession,
            dataTask: URLSessionDataTask,
            didReceive response: URLResponse,
            completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
        ) {
            lock.lock()
            let reqId = idsByTask[dataTask.taskIdentifier]
            lock.unlock()
            if let reqId = reqId, let http = response as? HTTPURLResponse {
                emitFetchToJS(["id": reqId, "type": "status", "status": http.statusCode])
            }
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            lock.lock()
            let reqId = idsByTask[dataTask.taskIdentifier]
            lock.unlock()
            guard let reqId = reqId else { return }
            let chunk = String(decoding: data, as: UTF8.self)
            emitFetchToJS(["id": reqId, "type": "chunk", "data": chunk])
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            lock.lock()
            let reqId = idsByTask.removeValue(forKey: task.taskIdentifier)
            if let reqId = reqId {
                tasksById.removeValue(forKey: reqId)
            }
            lock.unlock()
            guard let reqId = reqId else { return }

            if let error = error {
                let nsErr = error as NSError
                if nsErr.code == NSURLErrorCancelled { return }
                emitFetchToJS(["id": reqId, "type": "error", "error": error.localizedDescription])
            } else {
                emitFetchToJS(["id": reqId, "type": "done"])
            }
        }

        private func emitFetchToJS(_ payload: [String: Any]) {
            guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: jsonData, encoding: .utf8) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__KHOAARIS_FETCH_CB__ && window.__KHOAARIS_FETCH_CB__(\(json));", completionHandler: nil)
            }
        }

        private func emitFSToJS(_ payload: [String: Any]) {
            guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: jsonData, encoding: .utf8) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__KHOAARIS_FS_CB__ && window.__KHOAARIS_FS_CB__(\(json));", completionHandler: nil)
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if let url = navigationAction.request.url,
               let scheme = url.scheme,
               scheme == "http" || scheme == "https" {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }
    }
}

final class LocalBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private func webRootURL() -> URL? {
        if let res = Bundle.main.resourceURL {
            let webDir = res.appendingPathComponent("web", isDirectory: true)
            if FileManager.default.fileExists(atPath: webDir.path) {
                return webDir
            }
        }
        return Bundle.main.resourceURL
    }

    private func mimeType(for pathExtension: String) -> String {
        switch pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "svg": return "image/svg+xml"
        case "woff2": return "font/woff2"
        case "ico": return "image/x-icon"
        default: return "application/octet-stream"
        }
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let reqURL = urlSchemeTask.request.url,
              let root = webRootURL() else {
            urlSchemeTask.didFailWithError(NSError(domain: "KhoaAgentAris", code: 404))
            return
        }

        var relativePath = reqURL.path
        if relativePath.isEmpty || relativePath == "/" {
            relativePath = "/index.html"
        }
        if relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }

        var fileURL = root.appendingPathComponent(relativePath)
        if !FileManager.default.fileExists(atPath: fileURL.path) {
            fileURL = root.appendingPathComponent("index.html")
        }

        guard let data = try? Data(contentsOf: fileURL) else {
            urlSchemeTask.didFailWithError(NSError(domain: "KhoaAgentAris", code: 404))
            return
        }

        let headers: [String: String] = [
            "Content-Type": mimeType(for: fileURL.pathExtension),
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-cache"
        ]
        if let response = HTTPURLResponse(
            url: reqURL,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } else {
            urlSchemeTask.didFailWithError(NSError(domain: "KhoaAgentAris", code: 500))
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}
