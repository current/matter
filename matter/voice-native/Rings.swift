import Darwin
import Synchronization

/// A Mach semaphore: `signal()` is safe on a real-time audio thread (no allocation, no lock).
final class WakeSignal: @unchecked Sendable {
  private var semaphore: semaphore_t = 0

  init() { semaphore_create(mach_task_self_, &semaphore, SYNC_POLICY_FIFO, 0) }
  deinit { semaphore_destroy(mach_task_self_, semaphore) }

  func signal() { semaphore_signal(semaphore) }
  func wait() { semaphore_wait(semaphore) }

  /// Returns false on timeout.
  func wait(timeoutMs: Int) -> Bool {
    let timeout = mach_timespec_t(
      tv_sec: UInt32(timeoutMs / 1000), tv_nsec: clock_res_t((timeoutMs % 1000) * 1_000_000))
    return semaphore_timedwait(semaphore, timeout) == KERN_SUCCESS
  }
}

/// Single-producer single-consumer queue of plain values; push and pop never allocate or lock.
final class SPSCRing<Element>: @unchecked Sendable {
  private let mask: Int
  private let storage: UnsafeMutablePointer<Element>
  private let head = Atomic<Int>(0)
  private let tail = Atomic<Int>(0)

  init(capacity: Int, empty: Element) {
    precondition(capacity > 0 && capacity & (capacity - 1) == 0, "capacity must be a power of two")
    mask = capacity - 1
    storage = .allocate(capacity: capacity)
    storage.initialize(repeating: empty, count: capacity)
  }

  deinit {
    storage.deinitialize(count: mask + 1)
    storage.deallocate()
  }

  @discardableResult
  func push(_ value: Element) -> Bool {
    let h = head.load(ordering: .relaxed)
    if h - tail.load(ordering: .acquiring) > mask { return false }
    storage[h & mask] = value
    head.store(h + 1, ordering: .releasing)
    return true
  }

  func pop() -> Element? {
    let t = tail.load(ordering: .relaxed)
    if t == head.load(ordering: .acquiring) { return nil }
    let value = storage[t & mask]
    tail.store(t + 1, ordering: .releasing)
    return value
  }
}

/// Single-producer single-consumer ring of float samples, indexed by absolute sample counts.
final class SampleRing: @unchecked Sendable {
  let capacity: Int
  private let mask: Int
  let samples: UnsafeMutablePointer<Float>
  /// Absolute count of samples written; owned by the producer.
  let writeIndex = Atomic<Int>(0)
  /// Absolute count of samples consumed; owned by the consumer.
  let readIndex = Atomic<Int>(0)

  init(capacity: Int) {
    precondition(capacity > 0 && capacity & (capacity - 1) == 0, "capacity must be a power of two")
    self.capacity = capacity
    mask = capacity - 1
    samples = .allocate(capacity: capacity)
    samples.initialize(repeating: 0, count: capacity)
  }

  deinit { samples.deallocate() }

  @inline(__always) func at(_ index: Int) -> Float { samples[index & mask] }
  @inline(__always) func set(_ index: Int, _ value: Float) { samples[index & mask] = value }

  /// Producer: free space right now.
  func free() -> Int { capacity - (writeIndex.load(ordering: .relaxed) - readIndex.load(ordering: .acquiring)) }

  /// Producer: copies up to `count` samples; returns how many fit.
  func write(_ source: UnsafePointer<Float>, count: Int) -> Int {
    let w = writeIndex.load(ordering: .relaxed)
    let n = min(count, capacity - (w - readIndex.load(ordering: .acquiring)))
    for i in 0..<n { samples[(w + i) & mask] = source[i] }
    writeIndex.store(w + n, ordering: .releasing)
    return n
  }
}

/// A float stored in an atomic word, for levels and gains shared between threads.
final class AtomicFloat: @unchecked Sendable {
  private let bits: Atomic<UInt32>
  init(_ value: Float) { bits = Atomic(value.bitPattern) }
  func load() -> Float { Float(bitPattern: bits.load(ordering: .relaxed)) }
  func store(_ value: Float) { bits.store(value.bitPattern, ordering: .relaxed) }
  func exchange(_ value: Float) -> Float {
    Float(bitPattern: bits.exchange(value.bitPattern, ordering: .relaxed))
  }
  /// Raises the stored value to at least `value` (peak hold).
  func raise(to value: Float) {
    var current = bits.load(ordering: .relaxed)
    while Float(bitPattern: current) < value {
      let (exchanged, original) = bits.compareExchange(
        expected: current, desired: value.bitPattern, ordering: .relaxed)
      if exchanged { return }
      current = original
    }
  }
}
