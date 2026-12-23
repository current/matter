// /?v=a, b, c or sidebyside opens that front page, whichever one is at /.
const wanted = new URLSearchParams(location.search).get("v");
if (location.pathname === "/" && /^([abc]|sidebyside)$/.test(wanted ?? ""))
  location.replace(`/drafts/${wanted}`);

/** The install command is a button that copies itself. */
for (const button of document.querySelectorAll(".command")) {
  const word = button.querySelector("span");
  let back;
  button.addEventListener("click", async () => {
    const command = button.querySelector("code");
    try {
      await navigator.clipboard.writeText(command.textContent);
      word.textContent = "Copied";
    } catch {
      // No clipboard here, so select the line for the reader to copy.
      getSelection().selectAllChildren(command);
      word.textContent = "Selected";
    }
    clearTimeout(back);
    back = setTimeout(() => (word.textContent = "Copy"), 1_600);
  });
}
