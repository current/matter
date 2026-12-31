package com.margelo.nitro.app.t3uikit

import android.content.Context
import android.content.res.Configuration
import android.animation.ValueAnimator
import android.graphics.drawable.GradientDrawable
<<<<<<< refs/up/ours
||||||| refs/up/base
import android.view.Gravity
=======
import android.view.Gravity
import android.view.MotionEvent
>>>>>>> refs/up/theirs
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
<<<<<<< refs/up/ours
import android.widget.Button
import android.widget.TextView
import android.text.StaticLayout
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callSync
||||||| refs/up/base
import android.widget.ImageButton
import android.widget.ImageView
=======
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageButton
import android.widget.ImageView
import androidx.core.content.ContextCompat
>>>>>>> refs/up/theirs
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.EndAnchoredList
import com.margelo.nitro.renderer.HybridListView
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.NitroViewGroup
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt

class HybridKeyboardInsetView
private constructor(
  private val host: KeyboardInsetHostView,
  override val nativeState: ViewState,
) : HybridKeyboardInsetViewSpec(), NativeView, ViewOperations by nativeState {
  override fun setChatController(controller: Callback<(ChatMetrics) -> ChatPosition>?) {
    host.controller = controller
  }

  override fun measureChat(count: Double, user: Double, answer: Double, card: Double, anchor: Double) {
    host.measureChat(count.toInt(), user.toInt(), answer.toInt(), card.toInt(), anchor.toInt())
  }

  override var contentRise: Double
    get() = host.contentRise.toDouble()
    set(value) {
      host.contentRise = value.toFloat()
    }

  init {
    nativeState.bind(this)
  }

  companion object : HybridKeyboardInsetViewSpec.Companion {
    override fun constructor(): HybridKeyboardInsetView {
      val host = KeyboardInsetHostView(AndroidHost.context)
      return HybridKeyboardInsetView(host, ViewState(host))
    }
  }
}

internal class KeyboardInsetHostView(context: Context) : NitroViewGroup(context) {
  private val density = context.resources.displayMetrics.density
  private val scrollToEndSizePx = (40 * density).roundToInt()
  private val scrollToEndMarginPx = (16 * density).roundToInt()
  private val releaseDragPx = 16 * density
  private val scrollToEndButton = makeScrollToEndButton(context)

  private var imeWindowPx = 0
  private var navWindowPx = 0
  // How far the riding children currently lift for the keyboard.
  private var imeBottomPx = 0
  private var boundList: EndAnchoredList? = null

  var controller: Callback<(ChatMetrics) -> ChatPosition>? = null
  private var recycler: RecyclerView? = null
  private var count = 0
  private var user = -1
  private var answer = -1
  private var card = -1
  private var anchor = -1
  private var room = 0
  private var covered = 0
  private var applying = false
  private var reader = false
  private var scheduled = false
  private var offset = 0
  private var referenceId = RecyclerView.NO_ID
  private var referenceTop = 0
  private var lineView: View? = null
  private var character = 0
  private var lineTop = 0
  private var seek = false
  private var nextEvent = "layout"

  fun measureChat(count: Int, user: Int, answer: Int, card: Int, anchor: Int) {
    this.count = count
    this.user = user
    this.answer = answer
    this.card = card
    this.anchor = anchor
    schedule()
  }

  private fun schedule() {
    if (scheduled || controller == null || !isAttachedToWindow) return
    scheduled = true
    postOnAnimation {
      scheduled = false
      measurePosition()
    }
  }

  override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
    if (controller != null && recycler?.hasFocus() == true &&
      event.action == android.view.KeyEvent.ACTION_DOWN) {
      when (event.keyCode) {
        android.view.KeyEvent.KEYCODE_MOVE_END -> {
          nextEvent = "latest"
          schedule()
          return true
        }
        android.view.KeyEvent.KEYCODE_MOVE_HOME, android.view.KeyEvent.KEYCODE_PAGE_UP,
        android.view.KeyEvent.KEYCODE_DPAD_UP -> {
          nextEvent = "input"
          schedule()
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun rememberLine(view: View, y: Int): Boolean {
    if (y >= view.height) return false
    val layout = view.tag as? StaticLayout
    if (layout != null && layout.lineCount > 0) {
      val line = layout.getLineForVertical(y.coerceAtLeast(0))
      lineView = view
      character = layout.getLineStart(line)
      lineTop = layout.getLineTop(line)
      return true
    }
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val child = view.getChildAt(i)
        if (rememberLine(child, y - child.top)) {
          lineTop += child.top
          return true
        }
      }
    }
    return false
  }

  private fun lineShift(cell: View?): Int {
    var view = lineView ?: return 0
    val layout = view.tag as? StaticLayout ?: return 0
    if (character > layout.text.length) return 0
    var y = layout.getLineTop(layout.getLineForOffset(character))
    while (view !== cell) {
      y += view.top
      view = view.parent as? View ?: return 0
    }
    return y - lineTop
  }

  private val listener = object : RecyclerView.OnScrollListener() {
    override fun onScrollStateChanged(list: RecyclerView, newState: Int) {
      if (newState == RecyclerView.SCROLL_STATE_DRAGGING) {
        reader = true
        nextEvent = "input"
        schedule()
      } else if (newState == RecyclerView.SCROLL_STATE_IDLE) {
        reader = false
      }
    }

    override fun onScrolled(list: RecyclerView, dx: Int, dy: Int) {
      offset += dy
      if (applying) return
      // RecyclerView reports real consumed deltas for wheel, keyboard, accessibility
      // and touch. Snapshot/layout notifications have zero delta.
      if (dy != 0 && nextEvent != "input" && !seek) nextEvent = "scroll"
      schedule()
    }
  }

  private val layoutListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> schedule() }

  private fun measurePosition() {
    val callback = controller ?: return
    val list = recycler ?: return
    val manager = list.layoutManager as? LinearLayoutManager ?: return
    if (count == 0 || manager.itemCount != count || list.childCount == 0) return
    if (list.isComputingLayout || list.hasPendingAdapterUpdates() || (seek && list.isLayoutRequested)) {
      schedule()
      return
    }
    val viewport = list.height - list.paddingTop - list.paddingBottom + room
    if (viewport <= 0) return
    val first = manager.findFirstVisibleItemPosition()
    val visible = manager.findViewByPosition(first) ?: return
    val reference = manager.findViewByPosition(anchor)?.takeIf {
      list.getChildItemId(it) == referenceId && referenceId != RecyclerView.NO_ID
    }
    // Coordinates are local to attached rows until the first row is reached. A
    // stable cell bridges zero-delta relayouts, including a history prepend.
    val relative = visible.top - list.paddingTop
    offset = when {
      first == 0 -> -relative
      seek -> viewport - relative
      reference != null -> referenceTop - (reference.top - list.paddingTop)
      else -> offset
    }
    if (first > 0 && offset < viewport) offset = viewport
    seek = false
    val last = manager.findViewByPosition(count - 1)
    val end = offset + (last?.bottom ?: list.getChildAt(list.childCount - 1).bottom) - list.paddingTop
    fun dp(px: Int) = px.toDouble() / density
    fun cell(index: Int) = if (index < 0) null else manager.findViewByPosition(index)
    fun top(view: View?) = if (view == null) -1.0 else dp(offset + view.top - list.paddingTop)
    val message = cell(user)
    val request = cell(card)
    val event = nextEvent
    nextEvent = "layout"
    val selected = (list.findFocus() as? TextView)?.hasSelection() == true
    val metrics = ChatMetrics(event, dp(viewport), dp(offset), dp(end), last != null,
      selected, dp(lineShift(reference)),
      top(message), dp(message?.height ?: 0), top(cell(answer)),
      top(request), dp(request?.height ?: 0), first.toDouble(), top(visible), top(cell(anchor)),
      !ValueAnimator.areAnimatorsEnabled())
    val command = runCatching { callback.callSync(metrics) }.getOrNull() ?: return
    if (command.seekIndex >= 0) {
      seek = true
      manager.scrollToPositionWithOffset(command.seekIndex.toInt(), viewport - 1)
      schedule()
      return
    }
    anchor = first
    referenceId = list.getChildItemId(visible)
    referenceTop = offset + relative
    lineView = null
    rememberLine(visible, -relative)
    applying = true
    try {
      val nextRoom = (command.room * density).roundToInt()
      if (room != nextRoom) {
        room = nextRoom
        boundList?.setExtraBottomPaddingPx(covered + room)
      }
      if (event == "latest" || command.animating) {
        reader = false
        list.stopScroll()
      }
      if (!reader && (!selected || event == "latest") && event != "input" && event != "scroll") {
        val delta = (command.top * density).roundToInt() - offset
        if (last == null && command.following) {
          seek = true
          manager.scrollToPositionWithOffset(count - 1, 0)
          schedule()
        } else if (delta != 0) {
          val before = offset
          list.scrollBy(0, delta)
          if (offset != before) schedule()
        }
      }
    } finally {
      applying = false
    }
    if (command.animating) schedule()
    if (scrollToEndButton.text.toString() != command.label) {
      scrollToEndButton.text = command.label
      scrollToEndButton.visibility = if (command.label.isEmpty()) View.GONE else View.VISIBLE
      positionScrollToEndButton()
    }
  }

  var contentRise: Float = 0f
    set(value) {
      if (field == value) return
      field = value
      applyInsetsToChildren()
    }

  init {
    addView(scrollToEndButton)
    scrollToEndButton.setOnClickListener {
      nextEvent = "latest"
      schedule()
    }

    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      updateIme(insets)
      insets
    }

    ViewCompat.setWindowInsetsAnimationCallback(
      this,
      object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
        override fun onProgress(
          insets: WindowInsetsCompat,
          runningAnimations: MutableList<WindowInsetsAnimationCompat>,
        ): WindowInsetsCompat {
          updateIme(insets)
          return insets
        }
      },
    )
  }

  private fun makeScrollToEndButton(context: Context): Button {
    val isDark =
      (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    val bg = GradientDrawable().apply {
      cornerRadius = scrollToEndSizePx / 2f
      setColor(if (isDark) 0xFF1F1F23.toInt() else 0xFFFFFFFF.toInt())
      setStroke((1 * density).roundToInt().coerceAtLeast(1), if (isDark) 0xFF3F3F46.toInt() else 0xFFE4E4E7.toInt())
    }
    return Button(context).apply {
      background = bg
      isAllCaps = false
      setSingleLine()
      setPadding(scrollToEndMarginPx, 0, scrollToEndMarginPx, 0)
      setTextColor(if (isDark) 0xFFFAFAFA.toInt() else 0xFF18181B.toInt())
      elevation = 6f * density
      visibility = View.GONE
    }
  }

  private fun updateIme(insets: WindowInsetsCompat) {
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
    val nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
    if (imeWindowPx == ime && navWindowPx == nav) return
    imeWindowPx = ime
    navWindowPx = nav
    applyInsetsToChildren()
  }

  private fun isRiding(child: View): Boolean {
    if (child === scrollToEndButton || child is HybridListView.ListViewShell) return false
    val childHeight = child.height.takeIf { it > 0 } ?: child.measuredHeight
    return height > 0 && childHeight > 0 && childHeight < height - (48 * density).roundToInt()
  }

  // The riding children lift together just far enough to keep the lowest 8 dp above the keyboard.
  // Resting at the navigation inset plus 8 dp that is the keyboard's overlap past the navigation
  // bar; a composer resting lower, beside an expanded split's sidebar tab bar, travels further.
  private fun keyboardLiftPx(): Int {
    if (imeWindowPx <= navWindowPx) return 0
    var lowestGap = -1
    for (i in 0 until childCount) {
      val child = getChildAt(i)
      if (!isRiding(child)) continue
      val gap = height - child.bottom
      if (lowestGap < 0 || gap < lowestGap) lowestGap = gap
    }
    if (lowestGap < 0) return imeWindowPx - navWindowPx
    val location = IntArray(2)
    getLocationInWindow(location)
    val belowView = (rootView.height - location[1] - height).coerceAtLeast(0)
    return (imeWindowPx - belowView - lowestGap + (8 * density).roundToInt()).coerceAtLeast(0)
  }

  private fun findList(root: ViewGroup): HybridListView.ListViewShell? {
    for (i in 0 until root.childCount) {
      val child = root.getChildAt(i)
      if (child is HybridListView.ListViewShell) return child
      if (child is ViewGroup && child !is KeyboardInsetHostView) findList(child)?.let { return it }
    }
    return null
  }

  private fun syncBoundList() {
    val shell = findList(this)
    boundList = shell?.endAnchoredList
    val list = shell?.getChildAt(0) as? RecyclerView
    if (recycler === list) return
    recycler?.removeOnScrollListener(listener)
    recycler?.removeOnLayoutChangeListener(layoutListener)
    recycler = list
    list?.addOnScrollListener(listener)
    list?.addOnLayoutChangeListener(layoutListener)
    offset = 0
    referenceId = RecyclerView.NO_ID
    lineView = null
    room = 0
  }

  /** A page that only scrolls, unlike a chat or a screen whose composer rides on the keyboard. */
  private val isPage: Boolean
    get() = !anchorsToEnd && (0 until childCount).none { isRiding(getChildAt(it)) }

  fun releaseKeyboard() {
    val focus = rootView.findFocus()?.takeIf { it.onCheckIsTextEditor() } ?: return
    focus.clearFocus()
    ContextCompat.getSystemService(context, InputMethodManager::class.java)
      ?.hideSoftInputFromWindow(windowToken, 0)
  }

  private var touchX = 0f
  private var touchY = 0f
  private var mayRelease = false

  // Watched here rather than intercepted, so rows, the list and a sheet still get every touch.
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        touchX = event.x
        touchY = event.y
        mayRelease = imeWindowPx > navWindowPx && isPage && !scrollsText(touchX, touchY)
      }
      MotionEvent.ACTION_MOVE -> {
        val dragged = abs(event.y - touchY)
        if (mayRelease && dragged > releaseDragPx && dragged > abs(event.x - touchX)) {
          mayRelease = false
          releaseKeyboard()
        }
      }
      MotionEvent.ACTION_UP -> {
        val slop = ViewConfiguration.get(context).scaledTouchSlop
        if (mayRelease && hypot(event.x - touchX, event.y - touchY) <= slop && isEmptyAt(touchX, touchY)) {
          releaseKeyboard()
        }
        mayRelease = false
      }
      MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> mayRelease = false
    }
    return super.dispatchTouchEvent(event)
  }

  private fun scrollsText(x: Float, y: Float): Boolean =
    viewsAt(x, y).any { it is EditText && (it.canScrollVertically(1) || it.canScrollVertically(-1)) }

  private fun isEmptyAt(x: Float, y: Float): Boolean =
    viewsAt(x, y).none { it.isClickable || it is EditText }

  /** The views under a point, outermost first. */
  private fun viewsAt(x: Float, y: Float): List<View> {
    val found = ArrayList<View>()
    var group: ViewGroup? = this
    var localX = x
    var localY = y
    while (group != null) {
      val parent = group
      group = null
      for (index in parent.childCount - 1 downTo 0) {
        val child = parent.getChildAt(index)
        val childX = localX + parent.scrollX - child.x
        val childY = localY + parent.scrollY - child.y
        if (child.visibility != View.VISIBLE || childX < 0 || childY < 0 || childX >= child.width || childY >= child.height) {
          continue
        }
        found += child
        localX = childX
        localY = childY
        group = child as? ViewGroup
        break
      }
    }
    return found
  }

  private fun applyInsetsToChildren() {
    syncBoundList()
    imeBottomPx = keyboardLiftPx()
    val translation = -imeBottomPx.toFloat()

    var coveredPx = 0
    for (i in 0 until childCount) {
      val child = getChildAt(i)
      if (isRiding(child)) {
        child.translationY = translation
        // A child floating nearer the top rides the keyboard too, but covers none of the list's end.
        if (height - child.bottom < child.top) {
          coveredPx = max(coveredPx, height - child.top + imeBottomPx)
        }
      }
    }
    // Content placed part-way down keeps that place in the space the composer and keyboard leave.
    val rise = -coveredPx * contentRise
    for (i in 0 until childCount) {
      val child = getChildAt(i)
      if (child === scrollToEndButton || child is HybridListView.ListViewShell) continue
      val childHeight = child.height.takeIf { it > 0 } ?: child.measuredHeight
      if (height > 0 && childHeight >= height - (48 * density).roundToInt()) {
        child.translationY = rise
      }
    }

<<<<<<< refs/up/ours
    covered = if (controller != null) coveredPx else overlayHeight + imeBottomPx
    boundList?.setExtraBottomPaddingPx(covered + room)
    positionScrollToEndButton()
    schedule()
||||||| refs/up/base
    // Pad the scrolling list's bottom by composer overlay height + active IME height so messages stay visible.
    val extraListBottom = overlayHeight + imeBottomPx
    boundList?.setExtraBottomPaddingPx(extraListBottom)

    positionScrollToEndButton(overlayHeight)
=======
    // The list runs under the composer to the bottom edge, so its padding starts at the composer's
    // top edge. The composer's height alone leaves out the navigation inset it rests above.
    val listBottom = max(coveredPx, imeBottomPx)
    boundList?.setExtraBottomPaddingPx(listBottom)

    positionScrollToEndButton(listBottom)
>>>>>>> refs/up/theirs
  }

<<<<<<< refs/up/ours
  private fun positionScrollToEndButton() {
    if (width <= 0 || height <= 0 || scrollToEndButton.visibility == View.GONE) return
    val top = (height - covered - scrollToEndSizePx - (12 * density).roundToInt()).coerceAtLeast(0)
||||||| refs/up/base
  private fun positionScrollToEndButton(overlayHeight: Int) {
    if (width <= 0 || height <= 0) return
    val left = width - scrollToEndSizePx - scrollToEndMarginPx
    val bottomClearance = overlayHeight + imeBottomPx + (12 * density).roundToInt()
    val top = (height - bottomClearance - scrollToEndSizePx).coerceAtLeast(0)
=======
  private fun positionScrollToEndButton(listBottom: Int) {
    if (width <= 0 || height <= 0) return
    val left = width - scrollToEndSizePx - scrollToEndMarginPx
    val bottomClearance = listBottom + (12 * density).roundToInt()
    val top = (height - bottomClearance - scrollToEndSizePx).coerceAtLeast(0)
>>>>>>> refs/up/theirs
    scrollToEndButton.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.AT_MOST),
      MeasureSpec.makeMeasureSpec(scrollToEndSizePx, MeasureSpec.EXACTLY),
    )
    val left = (width - scrollToEndButton.measuredWidth) / 2
    scrollToEndButton.layout(left, top, left + scrollToEndButton.measuredWidth, top + scrollToEndSizePx)
    if (indexOfChild(scrollToEndButton) != childCount - 1) scrollToEndButton.bringToFront()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    ViewCompat.requestApplyInsets(this)
    post { applyInsetsToChildren() }
  }

  override fun onViewAdded(child: View?) {
    super.onViewAdded(child)
    if (child !== scrollToEndButton) {
      post { applyInsetsToChildren() }
    }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val state = tag as? ViewState
    val desiredWidth = state?.layoutFrame?.width ?: 0.0
    val desiredHeight = state?.layoutFrame?.height ?: 0.0
    val w =
      if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED)
        (desiredWidth * density).roundToInt()
      else MeasureSpec.getSize(widthMeasureSpec)
    val h =
      if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED)
        (desiredHeight * density).roundToInt()
      else MeasureSpec.getSize(heightMeasureSpec)
    setMeasuredDimension(w, h)
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      if (child === scrollToEndButton) {
        child.measure(
          MeasureSpec.makeMeasureSpec(scrollToEndSizePx, MeasureSpec.EXACTLY),
          MeasureSpec.makeMeasureSpec(scrollToEndSizePx, MeasureSpec.EXACTLY),
        )
        continue
      }
      val childState = child.tag as? ViewState ?: continue
      val pixelWidth = (childState.layoutFrame.width * childState.density).roundToInt().coerceAtLeast(0)
      val pixelHeight = (childState.layoutFrame.height * childState.density).roundToInt().coerceAtLeast(0)
      child.measure(
        MeasureSpec.makeMeasureSpec(pixelWidth, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(pixelHeight, MeasureSpec.EXACTLY),
      )
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      if (child === scrollToEndButton) continue
      val childState = child.tag as? ViewState ?: continue
      val x = (childState.layoutFrame.x * childState.density).roundToInt()
      val y = (childState.layoutFrame.y * childState.density).roundToInt()
      child.layout(x, y, x + child.measuredWidth, y + child.measuredHeight)
    }
    applyInsetsToChildren()
  }

  companion object {
    /** The page a view is on, or null on a screen with a composer. */
    fun pageAround(view: View): KeyboardInsetHostView? =
      generateSequence(view.parent) { it.parent }
        .filterIsInstance<KeyboardInsetHostView>()
        .firstOrNull()
        ?.takeIf { it.isPage }
  }
}
