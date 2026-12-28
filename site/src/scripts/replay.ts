/** Buttons that play a group of placeholders loading, and then returning. */

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "button[data-replay]",
)) {
  const group = button.closest<HTMLElement>("[data-group]");
  if (!group) continue;
  button.hidden = false;
  button.addEventListener("click", async () => {
    // Nothing should fade in before it has arrived.
    const pictures = [...group.querySelectorAll<HTMLImageElement>(".real")];
    for (const picture of pictures) picture.loading = "eager";
    await Promise.allSettled(pictures.map((p) => p.decode()));
    group.classList.remove("playing");
    // Reading a layout value makes the browser restart the animation.
    void group.offsetWidth;
    group.classList.add("playing");
  });
}

// The library at the top loads once by itself, as soon as its pictures are in.
document
  .querySelector<HTMLButtonElement>("[data-autoplay] button[data-replay]")
  ?.click();
