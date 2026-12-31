import SwiftUI
import UIKit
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
        config.userContentController = contentController

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        let darkBg = UIColor(red: 6.0 / 255.0, green: 7.0 / 255.0, blue: 10.0 / 255.0, alpha: 1.0)
        webView.backgroundColor = darkBg
        webView.scrollView.backgroundColor = darkBg
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator

        context.coordinator.webView = webView

        if let url = URL(string: "khoaaris://app/index.html") {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, URLSessionDataDelegate {
        weak var webView: WKWebView?
        private var urlSession: URLSession!
        private var tasksById: [String: URLSessionDataTask] = [:]
        private var idsByTask: [Int: String] = [:]
        private let lock = NSLock()

        override init() {
            super.init()
            let sessionConfig = URLSessionConfiguration.default
            sessionConfig.timeoutIntervalForRequest = 120
            sessionConfig.timeoutIntervalForResource = 300
            self.urlSession = URLSession(configuration: sessionConfig, delegate: self, delegateQueue: nil)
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
                    emitToJS(["id": id, "type": "error", "error": "URL API không hợp lệ"])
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
                emitToJS(["id": reqId, "type": "status", "status": http.statusCode])
            }
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            lock.lock()
            let reqId = idsByTask[dataTask.taskIdentifier]
            lock.unlock()
            guard let reqId = reqId else { return }
            let chunk = String(decoding: data, as: UTF8.self)
            emitToJS(["id": reqId, "type": "chunk", "data": chunk])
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
                emitToJS(["id": reqId, "type": "error", "error": error.localizedDescription])
            } else {
                emitToJS(["id": reqId, "type": "done"])
            }
        }

        private func emitToJS(_ payload: [String: Any]) {
            guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: jsonData, encoding: .utf8) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__KHOAARIS_FETCH_CB__ && window.__KHOAARIS_FETCH_CB__(\(json));", completionHandler: nil)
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
