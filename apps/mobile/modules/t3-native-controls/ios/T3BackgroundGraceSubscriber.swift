import ExpoModulesCore
import UIKit

public final class T3BackgroundGraceSubscriber: ExpoAppDelegateSubscriber {
  private static let graceTimeoutSeconds: TimeInterval = 15
  private let lock = NSLock()
  private var task = UIBackgroundTaskIdentifier.invalid
  private var timeoutWorkItem: DispatchWorkItem?

  public func applicationWillResignActive(_ application: UIApplication) {
    beginGraceTaskIfNeeded(application)
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    beginGraceTaskIfNeeded(application)
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    endTask(application)
  }

  private func beginGraceTaskIfNeeded(_ application: UIApplication) {
    lock.lock()
    guard task == .invalid else {
      lock.unlock()
      return
    }
    let startedTask = application.beginBackgroundTask(withName: "T3 connection grace") { [weak self] in
      self?.endTask(application)
    }
    guard startedTask != .invalid else {
      lock.unlock()
      return
    }
    task = startedTask
    let workItem = DispatchWorkItem { [weak self] in
      self?.endTask(application, expectedTask: startedTask)
    }
    timeoutWorkItem = workItem
    lock.unlock()
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.graceTimeoutSeconds, execute: workItem)
  }

  private func endTask(
    _ application: UIApplication,
    expectedTask: UIBackgroundTaskIdentifier? = nil
  ) {
    lock.lock()
    if let expectedTask, task != expectedTask {
      lock.unlock()
      return
    }
    let workItem = timeoutWorkItem
    timeoutWorkItem = nil
    let activeTask = task
    task = .invalid
    lock.unlock()

    workItem?.cancel()
    if activeTask != .invalid {
      application.endBackgroundTask(activeTask)
    }
  }
}
