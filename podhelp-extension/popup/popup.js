(() => {
  "use strict";

  let savedTerms = [];
  let recentHistory = [];

  const enableToggle = document.getElementById("enable-toggle");
  const recentCountEl = document.getElementById("recent-count");
  const savedCountEl = document.getElementById("saved-count");
  const lookupForm = document.getElementById("lookup-form");
  const lookupInput = document.getElementById("lookup-input");
  const lookupResultEl = document.getElementById("lookup-result");
  const recentListEl = document.getElementById("recent-list");
  const savedListEl = document.getElementById("saved-list");

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function updateCounts() {
    recentCountEl.textContent = String(recentHistory.length);
    savedCountEl.textContent = String(savedTerms.length);
  }

  function isSaved(term) {
    return savedTerms.some((s) => s.term.toLowerCase() === term.toLowerCase());
  }

  function toggleSave(entry) {
    if (isSaved(entry.term)) {
      savedTerms = savedTerms.filter((s) => s.term.toLowerCase() !== entry.term.toLowerCase());
    } else {
      savedTerms = [entry, ...savedTerms];
    }
    chrome.storage.local.set({ savedTerms });
    updateCounts();
    renderRecent();
    renderSaved();
  }

  function buildCard(entry, { onSaveChanged } = {}) {
    const saved = isSaved(entry.term);
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="card-top">
        <div>
          <span class="card-term">${escapeHtml(entry.term)}</span>
          ${entry.phonetic ? `<span class="card-phonetic">${escapeHtml(entry.phonetic)}</span>` : ""}
        </div>
        <span class="card-cat">${escapeHtml(entry.partOfSpeech || "term")}</span>
      </div>
      <div class="card-meaning">${escapeHtml(entry.meaning)}</div>
      ${entry.example ? `<div class="card-example">"${escapeHtml(entry.example)}"</div>` : ""}
      <div class="card-actions">
        <button class="mini-btn save-btn">${saved ? "★ Saved" : "☆ Save"}</button>
      </div>
    `;
    card.querySelector(".save-btn").addEventListener("click", () => {
      toggleSave(entry);
      if (onSaveChanged) onSaveChanged();
    });
    return card;
  }

  function renderRecent() {
    recentListEl.innerHTML = "";
    if (recentHistory.length === 0) {
      recentListEl.innerHTML = `<div class="empty-state">No tough words detected yet.<br/>Watch a YouTube podcast with CC enabled!</div>`;
      return;
    }
    for (const item of recentHistory) {
      if (item && item.entry) {
        recentListEl.appendChild(buildCard(item.entry));
      }
    }
  }

  function renderSaved() {
    savedListEl.innerHTML = "";
    if (savedTerms.length === 0) {
      savedListEl.innerHTML = `<div class="empty-state">No saved terms yet.<br/>Click "☆ Save" on any word to bookmark it here.</div>`;
      return;
    }
    for (const entry of savedTerms) {
      savedListEl.appendChild(buildCard(entry));
    }
  }

  // Tabs
  document.querySelectorAll(".tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tabBtn.classList.add("active");
      document.getElementById(`tab-${tabBtn.dataset.tab}`).classList.add("active");
    });
  });

  enableToggle.addEventListener("change", () => {
    chrome.storage.local.set({ podhelpEnabled: enableToggle.checked });
  });

  lookupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const word = lookupInput.value.trim();
    if (!word) return;

    lookupResultEl.innerHTML = `<div class="empty-state">Looking up "<strong>${escapeHtml(word)}</strong>"...</div>`;

    chrome.runtime.sendMessage({ type: "PODHELP_LOOKUP", word }, (res) => {
      lookupResultEl.innerHTML = "";
      if (chrome.runtime.lastError || !res || !res.found) {
        lookupResultEl.innerHTML = `<div class="empty-state">No definition found for "<strong>${escapeHtml(word)}</strong>". Try checking the spelling or searching a root word.</div>`;
        return;
      }
      const renderResult = () => {
        lookupResultEl.innerHTML = "";
        lookupResultEl.appendChild(buildCard(res, { onSaveChanged: renderResult }));
      };
      renderResult();
    });
  });

  chrome.storage.local.get(["podhelpEnabled", "savedTerms", "recentHistory"], (data) => {
    enableToggle.checked = typeof data.podhelpEnabled === "boolean" ? data.podhelpEnabled : true;
    savedTerms = Array.isArray(data.savedTerms) ? data.savedTerms : [];
    recentHistory = Array.isArray(data.recentHistory) ? data.recentHistory : [];
    updateCounts();
    renderRecent();
    renderSaved();
  });
})();
