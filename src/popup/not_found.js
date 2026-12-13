document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.search);
  const reason = params.get("reason");
  if (reason === "no-subtitles") {
    const el = document.getElementById("not-found-message");
    if (el) {
      el.textContent =
        "Could not find subtitles for this YouTube video. Please select text manually or turn off YouTube subtitle summarization in settings.";
    }
  }
});
