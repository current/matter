# Matter Design

## What it does

Matter Design is a local design canvas built into Matter alongside your coding chats. You and your agents can create frames, edit vector and text layers, define design tokens with modes, build components with variants, animate keyframes, add WebGL shaders, click through prototypes, and hand a frame straight to a coding agent.

## How to start

1. Open **Settings → Bots & add-ons** and turn on **Matter Design**.
2. Click **Design** in the sidebar (or in the collapsed icon rail), run **Open Matter Design** from the command palette, or choose **Open in Matter Design** from a chat menu.
3. Click **New canvas** (or **New folder** under **Folders** to organize canvases), or ask an agent in a chat to create or update a design in Matter Design.
4. Use the canvas toolbar to edit directly: **Move** (`V`), **Hand** (`H`), **Frame** (`F`), **Rectangle** (`R`), **Text** (`T`), **Pen** (`P`), **Comment** (`C`), **Insert image**, and **Insert shader**.
5. Use **Play motion** (and the **Motion timeline**), **Preview interactions**, or **Present** to review motion and clickable flows.
6. To build a frame in code, select it and run **Build selected design in code** from the command palette (or hand it off from the editor). The coding agent receives the frame's code, design tokens, and a screenshot to implement with your project's components.

## What is not obvious

- **Snapshot a running page**: From the desktop preview browser, you can snapshot a live page into editable Matter Design frames and layers, or compare a design frame with your running build.
- **Local storage and privacy**: Canvases stay on your computer across chats under **Folders** and **Archive**. Only Google Fonts are fetched externally.
- **Token mode inheritance**: A frame's **Mode** inherits its page mode, which in turn inherits the work mode, unless you override it at the page or frame level.
- **Motion and reduced motion**: When system reduced motion is enabled, canvas motion playback stays still. The view menu also lets you toggle **Show comments**, **Pixel grid**, and **Reduce agent animations**.
- **Best in the Mac desktop app**: Matter Design targets the Mac desktop app; Safari, Firefox, and phone browsers still have gaps.
- **Project link for handoff**: Handing a design to a coding thread works best when the canvas is linked to a project; if it is not linked yet, Matter tells you before starting the build thread.
