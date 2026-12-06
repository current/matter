Pod::Spec.new do |s|
  s.name = 'T3VoiceRuntime'
  s.version = '1.0.0'
  s.summary = "Matter Voice Mode's native runtime on iOS."
  s.description = 'Captures the mic with voice processing, plays reply audio from a jitter buffer, speaks the Voice Mode runtime socket, and draws the orbs with Metal.'
  s.author = 'Matter'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Metal', 'MetalKit', 'QuartzCore'
  s.source_files = '*.swift'
end
