import Foundation

/// The app's name as its icon shows it, so Awake's build names itself.
let appDisplayName =
  Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "T3 Code"
