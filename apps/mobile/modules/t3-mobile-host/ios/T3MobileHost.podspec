Pod::Spec.new do |s|
  s.name = 'T3MobileHost'
  s.version = '1.0.0'
  s.summary = 'Mobile environment host and device automation bridge for GlassCode.'
  s.description = 'Provides LAN/Tailscale IP discovery, device state, and URL launching on iOS, pairing with the Android AccessibilityService and embedded HTTP/WebSocket host.'
  s.author = 'GlassCode'
  s.homepage = 'https://github.com/lingmulongtai/GlassCode'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
