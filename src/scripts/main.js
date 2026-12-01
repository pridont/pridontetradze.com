import { themeSwitch } from "./theme/index.js";

document.addEventListener("DOMContentLoaded", () => {
  themeSwitch();
  initMobileMenu();
  initMailLinks();
  initCiteBack();
});

// Following an inline citation to its reference adds a "↩" to that entry.
// It goes back in history rather than to an anchor, so the reader lands at
// the exact scroll position they jumped from — and since it only exists after
// an in-page jump, there is always a previous entry on this page to return to.
function initCiteBack() {
  document.addEventListener("click", (e) => {
    const cite = e.target.closest?.('a[href^="#bib-"]');
    if (!cite || cite.closest(".csl-entry")) return;
    const entry = document.getElementById(cite.hash.slice(1));
    if (!entry) return;

    // Jumping to the hash we're already on wouldn't add a history entry, so
    // "↩" would overshoot: drop the hash first so the jump pushes one.
    if (location.hash === cite.hash) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }

    document.querySelector(".cite-back")?.remove();
    const back = document.createElement("a");
    back.className = "cite-back";
    back.href = "#";
    back.textContent = "↩";
    back.setAttribute("aria-label", "Back to the citation");
    back.addEventListener("click", (ev) => {
      ev.preventDefault();
      back.remove();
      history.back();
    });
    entry.append(back);
  });
}

function initMailLinks() {
  document.querySelectorAll(".mail-link").forEach((link) => {
    const { mailUser, mailHost } = link.dataset;
    if (!mailUser || !mailHost) return;
    link.href = `mailto:${mailUser}@${mailHost}`;
  });
}

// Full-screen hamburger menu (native <dialog> — focus trap + Escape for free).
function initMobileMenu() {
  const menu = document.querySelector("#mobile-menu");
  const openBtn = document.querySelector("#menu-open");
  if (!menu || !openBtn || typeof menu.showModal !== "function") return;

  const setExpanded = (v) => openBtn.setAttribute("aria-expanded", String(v));
  const open = () => {
    menu.showModal();
    setExpanded(true);
  };
  const close = () => {
    if (menu.open) menu.close();
    setExpanded(false);
  };

  openBtn.addEventListener("click", open);
  document.querySelector("#menu-close")?.addEventListener("click", close);

  // Escape / native close also reset the button state.
  menu.addEventListener("cancel", () => setExpanded(false));
  menu.addEventListener("close", () => setExpanded(false));

  // Close on backdrop click and after choosing a destination.
  menu.addEventListener("click", (e) => {
    if (e.target === menu) close();
  });
  menu.querySelectorAll("a").forEach((a) => a.addEventListener("click", close));

  // Close if the viewport grows past the mobile breakpoint while open.
  window
    .matchMedia("(min-width: 901px)")
    .addEventListener("change", (e) => {
      if (e.matches && menu.open) close();
    });
}
