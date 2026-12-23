# Appearance

## What it does

**Settings → Appearance** lets you customize Matter's themes, typography, desktop window shell, sidebar layout, chat animations, and composer look. Every choice is saved per device so your Mac, browser, and phone can each use what fits best.

## How to start

1. Open **Settings → Appearance** (`⌘,` on Mac).
2. Under **Colors & themes**, pick a built-in or custom theme, choose light/dark halves, and adjust **Contrast** and **Glass opacity** under **Interface**.
3. Under **Typography**, pick your **Interface font** and **Interface font size**.
4. Under **Window** (desktop app):
   - Choose a Mac Dock **App icon**: **Luminous Pearl** or **Sunlit Quartz** on **Dark**, or **Sunlit Quartz** or **Pure Jet Ink** on **Light**.
   - Pick a **Shell material**: **Solid (default)**, **Transparent**, **Blur**, or **Liquid Glass**.
   - Tune **Shell transparency**, **Blur amount** (Mac with **Blur**), **Glass style** (**Regular** or **Clear**, Mac with **Liquid Glass**), **Shell color**, and **Shell grain**.
5. Under **Sidebar**, toggle **Show active subagents**, set **Subagent status alignment**, and pick which providers appear in the usage meters under **Show in the sidebar**.
6. Under **Chat**, configure **AI status**, **Streaming text**, **Gooey voice button**, **Thread ribbon**, and **Status bar**.
7. Under **Composer**, pick **Scroll edge** (**Fade**, **Shadow**, **Blur**, **Frost**, **Off**), **Composer material** (**Solid**, **Frosted**, **Glass**, **Tinted**, **Minimal**), **Composer style** (**Shelf**, **Compact**, **Pill**), and **Composer color**.

## What is not obvious

- **Mac Dock icon vs. Finder**: Changing the app icon updates the running Dock icon only and leaves Finder's signed app bundle unchanged. The choice is independent of your light or dark theme.
- **Material availability by OS**: **Blur amount** and **Glass style** are macOS-only. **Liquid Glass** uses macOS 26's native glass view and falls back to vibrancy on older macOS versions. Windows maps shell materials to Acrylic and Mica.
- **Fonts load lazily**: Geist is the default interface font. Bundled fonts download only when picked, the system font loads nothing extra, and **SF Pro Text** stays disabled until installed on your computer.
- **Streaming and reduced motion**: **Streaming text** only animates words while a reply is arriving; finished messages render plain, and opening an already-running thread does not replay earlier words. System reduced motion forces instant text and static AI status icons. Both settings include a **Replay preview** button that plays once instead of looping.
- **Status bar replaces the sidebar footer**: Turning on **Status bar** moves the active chat's branch, context, provider usage meters, and Settings into a bar below the page.
- **Inline vs. pop-out Voice button**: Turning off **Gooey voice button** places the dictation and **Voice mode** buttons side by side instead of popping Voice mode out on hover.
