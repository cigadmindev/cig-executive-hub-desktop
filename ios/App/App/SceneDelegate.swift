import UIKit
import WebKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = HubBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// The Hub's own screen, with the Hub's own native helpers plugged in.
class HubBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(HubPrintPlugin())
    }
}

// Printing (Nov 2026). The web page hands over a finished document; this
// lays it out off-screen and opens the iPhone print sheet, which can also
// save to Files, AirDrop or share it.
@objc(HubPrintPlugin)
public class HubPrintPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {
    public let identifier = "HubPrintPlugin"
    public let jsName = "HubPrint"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "printHtml", returnType: CAPPluginReturnPromise)
    ]

    private var printView: WKWebView?
    private var pending: CAPPluginCall?
    private var jobName = "Executive Hub"

    @objc func printHtml(_ call: CAPPluginCall) {
        guard let html = call.getString("html") else {
            call.reject("Nothing to print.")
            return
        }
        jobName = call.getString("title") ?? "Executive Hub"
        DispatchQueue.main.async {
            // Letter-sized, just out of sight, so the page lays out properly.
            let web = WKWebView(frame: CGRect(x: -2000, y: 0, width: 816, height: 1056))
            web.navigationDelegate = self
            web.alpha = 0.01
            self.bridge?.viewController?.view.addSubview(web)
            self.printView = web
            self.pending = call
            web.loadHTMLString(html, baseURL: URL(string: "https://hub.cigconcepts.com/"))
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // The document splits itself into pages once its fonts arrive.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.2) {
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = self.jobName
            let controller = UIPrintInteractionController.shared
            controller.printInfo = info
            controller.printFormatter = webView.viewPrintFormatter()
            controller.present(animated: true) { _, completed, error in
                if let error = error {
                    self.pending?.reject(error.localizedDescription)
                } else {
                    self.pending?.resolve(["printed": completed])
                }
                self.pending = nil
                self.printView?.removeFromSuperview()
                self.printView = nil
            }
        }
    }
}
