(() => {
  "use strict";

  const COOLDOWN_MS = 45000;
  const MAX_FEED_ITEMS = 30;

  // Common everyday English words to ignore so only tough/uncommon/technical words auto-trigger
  const COMMON_WORDS = new Set([
    "about","above","across","actually","after","again","against","almost","alone","along","already","also","although","always","among","another","answer","anyone","anything","anyway","around","asked","asking","available","away","back","because","become","becomes","becoming","before","began","begin","beginning","behind","being","believe","below","better","between","beyond","biggest","billion","black","board","books","both","break","bring","bringing","build","building","built","business","called","calling","cannot","cause","certain","chance","change","changes","changing","check","children","clear","clearly","close","closer","comes","coming","common","company","companies","completely","continue","could","country","course","create","created","creating","current","currently","customer","daily","decided","different","doing","dollars","during","earlier","early","easily","either","else","enough","especially","even","evening","every","everyone","everything","example","except","expect","experience","explain","family","far","faster","feeling","feels","fewer","finally","finding","first","following","force","forever","forget","found","fourth","friend","friends","front","fully","future","general","getting","given","gives","giving","going","gonna","gotten","great","greater","greatest","group","growing","guess","happened","happening","happens","happy","having","heard","hearing","heavy","hello","helpful","helping","helps","herself","higher","himself","history","holding","hours","house","however","human","hundred","ideas","important","including","increase","indeed","instead","interest","interesting","into","itself","keep","keeping","keeps","known","knows","large","larger","largest","later","latest","laugh","learn","learned","learning","least","leave","leaving","less","letter","level","levels","likely","listen","listening","little","living","local","longer","looked","looking","looks","losing","making","manage","many","market","matter","maybe","meaning","means","meant","member","members","mention","might","million","minutes","moment","money","month","months","months","morning","mostly","mother","moving","myself","named","names","nearly","necessary","needed","needs","neither","never","newest","night","nobody","normal","nothing","notice","number","numbers","obviously","often","older","once","online","opened","opening","order","other","others","otherwise","outside","overall","paper","particular","particularly","parts","party","passed","passing","people","perhaps","person","personal","phone","piece","place","places","planned","planning","playing","please","point","points","possible","possibly","power","pretty","probably","problem","problems","process","produce","product","program","project","provide","public","putting","question","questions","quick","quickly","quite","rather","reached","reading","ready","really","reason","reasons","receive","recent","recently","record","remember","report","research","result","results","return","right","running","saying","school","second","seconds","seeing","seems","sending","sense","series","serious","serve","service","several","shall","share","sharing","short","should","showing","shown","shows","sides","similar","simple","simply","since","single","sister","situation","small","smaller","social","somebody","someone","something","sometimes","somewhere","sorry","sound","sounds","speak","speaking","special","specific","spend","spending","spent","started","starting","starts","state","states","still","stop","stopped","story","strong","study","stuff","subject","such","suddenly","suggest","support","suppose","sure","system","taking","talked","talking","talks","telling","terms","thank","thanks","their","theirs","themselves","there","therefore","these","thing","things","think","thinking","thinks","third","those","though","thought","thoughts","thousand","three","through","throughout","together","tomorrow","tonight","total","totally","toward","towards","tried","tries","trying","turned","turning","turns","under","understand","understanding","unless","until","usually","value","various","version","videos","voice","waiting","walking","wanted","wanting","wants","watch","watching","water","weeks","weird","welcome","whatever","whether","which","while","white","whole","whose","window","within","without","woman","women","wonder","wondering","word","words","worked","working","works","world","worry","worse","worst","worth","would","write","writing","written","wrong","years","yesterday","young","yourself","youtube"
  ]);

  const ACADEMIC_SUFFIX_RE = /(ology|ism|ity|tion|sion|ment|ance|ence|ous|ical|ize|ise|ate|sis|graphy|cracy|nomics|phobia|metry|genesis|esque)$/i;

  let podhelpEnabled = true;
  let panelMinimized = false;
  let savedTerms = [];
  let recentMatches = []; // { entry, timestampSec, timestampLabel }
  let activeSpotlight = null;
  let lastSeenByTerm = new Map();
  let inFlightLookups = new Set();
  let lastCaptionText = "";
  let captionObserver = null;
  let pollInterval = null;
  let currentVideoId = "";

  // DOM refs
  let rootEl = null;
  let statusDotEl = null;
  let statusTextEl = null;
  let ccBannerEl = null;
  let tickerEl = null;
  let searchInputEl = null;
  let spotlightContainerEl = null;
  let feedContainerEl = null;
  let feedHeaderEl = null;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function getVideoElement() {
    return document.querySelector("video.html5-main-video") || document.querySelector("video");
  }

  function getVideoId() {
    try {
      const url = new URL(window.location.href);
      return url.searchParams.get("v") || "";
    } catch {
      return "";
    }
  }

  function isWatchPage() {
    return window.location.pathname === "/watch" && Boolean(getVideoId());
  }

  function isToughWord(rawWord) {
    const clean = rawWord.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9-]+$/g, "");
    if (!clean || clean.length < 2) return false;
    // Ignore pure numbers
    if (/^\d+$/.test(clean)) return false;

    const lower = clean.toLowerCase();
    if (COMMON_WORDS.has(lower)) return false;

    // Uppercase acronym like AGI, LLM, CRISPR, EBITDA (2-7 chars)
    if (/^[A-Z]{2,7}$/.test(clean) && clean !== "OK" && clean !== "TV" && clean !== "US" && clean !== "UK") {
      return true;
    }

    // Long or academic/technical word
    if (lower.length >= 8) return true;
    if (lower.length >= 6 && ACADEMIC_SUFFIX_RE.test(lower)) return true;

    return false;
  }

  function lookupWordLive(word, { manual = false, timestampSec = null } = {}) {
    const clean = String(word || "")
      .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9-]+$/g, "")
      .trim();
    if (!clean || clean.length < 2) return;

    const key = clean.toLowerCase();
    const now = Date.now();

    if (!manual) {
      const lastTime = lastSeenByTerm.get(key) || 0;
      if (now - lastTime < COOLDOWN_MS) return;
      if (inFlightLookups.has(key)) return;
    }

    inFlightLookups.add(key);

    if (manual) {
      spotlightContainerEl.innerHTML = `
        <div class="podhelp-empty">
          <div class="podhelp-empty-text">Looking up "<strong>${escapeHtml(clean)}</strong>"...</div>
        </div>
      `;
    }

    const video = getVideoElement();
    const sec = timestampSec !== null ? timestampSec : video ? Math.floor(video.currentTime) : 0;
    const timestampLabel = manual && timestampSec === null ? "Lookup" : formatTime(sec);

    chrome.runtime.sendMessage({ type: "PODHELP_LOOKUP", word: clean }, (res) => {
      inFlightLookups.delete(key);
      if (chrome.runtime.lastError || !res || !res.found) {
        if (manual) {
          spotlightContainerEl.innerHTML = `
            <div class="podhelp-empty">
              <div class="podhelp-empty-text">No definition found for "<strong>${escapeHtml(clean)}</strong>". Try a simpler root word or phrase.</div>
            </div>
          `;
        }
        return;
      }

      lastSeenByTerm.set(key, Date.now());

      const record = {
        entry: res,
        timestampSec: sec,
        timestampLabel
      };

      recentMatches = [
        record,
        ...recentMatches.filter((r) => r.entry.term.toLowerCase() !== res.term.toLowerCase())
      ].slice(0, MAX_FEED_ITEMS);

      activeSpotlight = record;
      chrome.storage.local.set({ recentHistory: recentMatches.slice(0, 30) });

      if (manual || !searchInputEl || !searchInputEl.value.trim()) {
        renderSpotlight();
      }
      renderFeed();
    });
  }

  function isTermSaved(termName) {
    return savedTerms.some((t) => t.term.toLowerCase() === termName.toLowerCase());
  }

  function toggleSaveTerm(entry) {
    const exists = isTermSaved(entry.term);
    if (exists) {
      savedTerms = savedTerms.filter((t) => t.term.toLowerCase() !== entry.term.toLowerCase());
    } else {
      savedTerms = [entry, ...savedTerms];
    }
    chrome.storage.local.set({ savedTerms });
    renderSpotlight();
  }

  function seekVideo(seconds) {
    const video = getVideoElement();
    if (video && Number.isFinite(seconds)) {
      video.currentTime = seconds;
    }
  }

  function createPanel() {
    if (document.getElementById("podhelp-root")) {
      rootEl = document.getElementById("podhelp-root");
      return;
    }

    rootEl = document.createElement("aside");
    rootEl.id = "podhelp-root";
    rootEl.innerHTML = `
      <div class="podhelp-header" id="podhelp-header">
        <div class="podhelp-brand">
          <div class="podhelp-logo">P</div>
          <div class="podhelp-title-wrap">
            <span class="podhelp-title">PODHELP</span>
            <span class="podhelp-status">
              <span class="podhelp-dot" id="podhelp-dot"></span>
              <span id="podhelp-status-text">Listening to captions</span>
            </span>
          </div>
        </div>
        <div class="podhelp-header-actions">
          <button class="podhelp-icon-btn" id="podhelp-toggle-active" title="Pause / Resume PODHELP">⏸</button>
          <button class="podhelp-icon-btn" id="podhelp-minimize-btn" title="Minimize / Expand">—</button>
        </div>
      </div>
      <div class="podhelp-body">
        <div class="podhelp-cc-banner" id="podhelp-cc-banner" style="display:none;">
          <span>Turn on YouTube Captions (CC) for live word detection.</span>
          <button class="podhelp-cc-btn" id="podhelp-enable-cc">Enable CC</button>
        </div>
        <div class="podhelp-ticker" id="podhelp-ticker">
          <div class="podhelp-ticker-label">Live Captions (click any word)</div>
          <div id="podhelp-ticker-words">Waiting for speech / captions...</div>
        </div>
        <div class="podhelp-search-wrap">
          <input type="text" class="podhelp-search" id="podhelp-search" placeholder="Type ANY tough word & press Enter..." />
          <button class="podhelp-search-btn" id="podhelp-search-btn">Ask</button>
        </div>
        <div id="podhelp-spotlight-container"></div>
        <div class="podhelp-feed-header" id="podhelp-feed-header" style="display:none;">
          <span>Heard in this podcast</span>
          <button class="podhelp-clear-btn" id="podhelp-clear-btn">Clear</button>
        </div>
        <div class="podhelp-feed" id="podhelp-feed"></div>
      </div>
    `;

    document.body.appendChild(rootEl);

    statusDotEl = rootEl.querySelector("#podhelp-dot");
    statusTextEl = rootEl.querySelector("#podhelp-status-text");
    ccBannerEl = rootEl.querySelector("#podhelp-cc-banner");
    tickerEl = rootEl.querySelector("#podhelp-ticker-words");
    searchInputEl = rootEl.querySelector("#podhelp-search");
    spotlightContainerEl = rootEl.querySelector("#podhelp-spotlight-container");
    feedContainerEl = rootEl.querySelector("#podhelp-feed");
    feedHeaderEl = rootEl.querySelector("#podhelp-feed-header");

    rootEl.querySelector("#podhelp-minimize-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      panelMinimized = !panelMinimized;
      chrome.storage.local.set({ panelMinimized });
      updatePanelState();
    });

    rootEl.querySelector("#podhelp-header").addEventListener("click", () => {
      if (panelMinimized) {
        panelMinimized = false;
        chrome.storage.local.set({ panelMinimized });
        updatePanelState();
      }
    });

    rootEl.querySelector("#podhelp-toggle-active").addEventListener("click", (e) => {
      e.stopPropagation();
      podhelpEnabled = !podhelpEnabled;
      chrome.storage.local.set({ podhelpEnabled });
      updatePanelState();
    });

    rootEl.querySelector("#podhelp-enable-cc").addEventListener("click", () => {
      const ccBtn = document.querySelector(".ytp-subtitles-button");
      if (ccBtn) {
        ccBtn.click();
        setTimeout(checkCaptionsEnabled, 400);
      }
    });

    rootEl.querySelector("#podhelp-clear-btn").addEventListener("click", () => {
      recentMatches = [];
      activeSpotlight = null;
      lastSeenByTerm.clear();
      renderSpotlight();
      renderFeed();
    });

    const triggerManualSearch = () => {
      const q = searchInputEl.value.trim();
      if (q) lookupWordLive(q, { manual: true });
    };

    rootEl.querySelector("#podhelp-search-btn").addEventListener("click", triggerManualSearch);
    searchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        triggerManualSearch();
      }
    });

    updatePanelState();
    renderSpotlight();
    renderFeed();
  }

  function updatePanelState() {
    if (!rootEl) return;

    if (!isWatchPage()) {
      rootEl.classList.add("podhelp-hidden");
      return;
    }

    rootEl.classList.remove("podhelp-hidden");
    rootEl.classList.toggle("podhelp-minimized", panelMinimized);

    const toggleBtn = rootEl.querySelector("#podhelp-toggle-active");
    if (podhelpEnabled) {
      statusDotEl.classList.remove("paused");
      statusTextEl.textContent = "Listening to captions";
      if (toggleBtn) toggleBtn.textContent = "⏸";
    } else {
      statusDotEl.classList.add("paused");
      statusTextEl.textContent = "Paused";
      if (toggleBtn) toggleBtn.textContent = "▶";
    }
  }

  function checkCaptionsEnabled() {
    if (!ccBannerEl) return;
    const ccBtn = document.querySelector(".ytp-subtitles-button");
    if (!ccBtn) {
      ccBannerEl.style.display = "none";
      return;
    }
    const isPressed = ccBtn.getAttribute("aria-pressed") === "true";
    ccBannerEl.style.display = isPressed ? "none" : "flex";
  }

  function renderTicker(text) {
    if (!tickerEl) return;
    if (!text) {
      tickerEl.textContent = "Waiting for speech / captions...";
      return;
    }
    const tokens = text.split(/\s+/).slice(-18);
    tickerEl.innerHTML = "";
    tokens.forEach((tok, idx) => {
      const span = document.createElement("span");
      span.className = `podhelp-ticker-word ${isToughWord(tok) ? "tough" : ""}`;
      span.textContent = tok;
      span.title = "Click to get meaning";
      span.addEventListener("click", () => {
        lookupWordLive(tok, { manual: true });
      });
      tickerEl.appendChild(span);
      if (idx < tokens.length - 1) {
        tickerEl.appendChild(document.createTextNode(" "));
      }
    });
  }

  function renderSpotlight() {
    if (!spotlightContainerEl) return;

    if (!activeSpotlight) {
      spotlightContainerEl.innerHTML = `
        <div class="podhelp-empty">
          <div class="podhelp-empty-text">
            Listening for any tough words in real time.<br/>
            No fixed dictionary limit — any complex word will pop up here automatically, or click any word above!
          </div>
          <button class="podhelp-demo-btn" id="podhelp-demo-btn">Test live lookup</button>
        </div>
      `;
      const demoBtn = spotlightContainerEl.querySelector("#podhelp-demo-btn");
      if (demoBtn) {
        demoBtn.addEventListener("click", () => {
          const samplePool = ["Ubiquitous", "Epistemology", "Asymmetry", "Arbitrage", "Neuroplasticity", "Pragmatic"];
          const pick = samplePool[Math.floor(Math.random() * samplePool.length)];
          lookupWordLive(pick, { manual: true });
        });
      }
      return;
    }

    const { entry, timestampSec, timestampLabel } = activeSpotlight;
    const saved = isTermSaved(entry.term);

    spotlightContainerEl.innerHTML = `
      <div class="podhelp-spotlight">
        <div class="podhelp-spotlight-top">
          <div>
            <div class="podhelp-term-name">
              ${escapeHtml(entry.term)}
              ${entry.phonetic ? `<span class="podhelp-phonetic">${escapeHtml(entry.phonetic)}</span>` : ""}
            </div>
            <div class="podhelp-badges" style="margin-top:4px;">
              <span class="podhelp-cat-badge">${escapeHtml(entry.partOfSpeech || "term")}</span>
              ${
                timestampLabel
                  ? `<span class="podhelp-time-badge" id="podhelp-seek-badge" title="Jump to this moment">${escapeHtml(
                      timestampLabel
                    )}</span>`
                  : ""
              }
            </div>
          </div>
          <button class="podhelp-save-btn ${saved ? "saved" : ""}" id="podhelp-save-btn" title="Bookmark term">
            ${saved ? "★ Saved" : "☆ Save"}
          </button>
        </div>
        <div class="podhelp-meaning">${escapeHtml(entry.meaning)}</div>
        ${entry.example ? `<div class="podhelp-example">"${escapeHtml(entry.example)}"</div>` : ""}
      </div>
    `;

    spotlightContainerEl.querySelector("#podhelp-save-btn").addEventListener("click", () => {
      toggleSaveTerm(entry);
    });

    const seekBadge = spotlightContainerEl.querySelector("#podhelp-seek-badge");
    if (seekBadge && Number.isFinite(timestampSec)) {
      seekBadge.addEventListener("click", () => seekVideo(timestampSec));
    }
  }

  function renderFeed() {
    if (!feedContainerEl || !feedHeaderEl) return;

    if (recentMatches.length === 0) {
      feedHeaderEl.style.display = "none";
      feedContainerEl.innerHTML = "";
      return;
    }

    feedHeaderEl.style.display = "flex";
    feedContainerEl.innerHTML = "";

    for (const item of recentMatches) {
      const div = document.createElement("div");
      div.className = "podhelp-feed-item";
      if (activeSpotlight && activeSpotlight.entry.term.toLowerCase() === item.entry.term.toLowerCase()) {
        div.classList.add("active");
      }
      div.innerHTML = `
        <div class="podhelp-feed-left">
          <div class="podhelp-feed-term">${escapeHtml(item.entry.term)}</div>
          <div class="podhelp-feed-preview">${escapeHtml(item.entry.meaning)}</div>
        </div>
        <div class="podhelp-feed-time">${escapeHtml(item.timestampLabel)}</div>
      `;
      div.addEventListener("click", () => {
        activeSpotlight = item;
        renderSpotlight();
        renderFeed();
      });
      feedContainerEl.appendChild(div);
    }
  }

  function processCaptionText(text) {
    if (!podhelpEnabled || !text) return;

    renderTicker(text);

    const words = text.split(/\s+/);
    const toughCandidates = [];
    for (const w of words) {
      if (isToughWord(w)) {
        toughCandidates.push(w);
      }
    }

    // Look up up to 2 tough words per caption update to keep it smooth
    for (const candidate of toughCandidates.slice(-2)) {
      lookupWordLive(candidate, { manual: false });
    }
  }

  function readCurrentCaptions() {
    if (!isWatchPage() || !podhelpEnabled) return;

    // Support both standard YouTube caption segments and auto-caption containers
    let segments = document.querySelectorAll(".ytp-caption-segment");
    if (!segments || segments.length === 0) {
      segments = document.querySelectorAll(".ytp-caption-window-container .captions-text span");
    }
    if (!segments || segments.length === 0) return;

    const text = Array.from(segments)
      .map((el) => el.textContent || "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (text && text !== lastCaptionText) {
      lastCaptionText = text;
      processCaptionText(text);
    }
  }

  function startCaptionObserver() {
    if (captionObserver) captionObserver.disconnect();
    if (pollInterval) clearInterval(pollInterval);

    captionObserver = new MutationObserver(() => {
      readCurrentCaptions();
    });
    captionObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });

    pollInterval = setInterval(() => {
      readCurrentCaptions();
      checkCaptionsEnabled();
      const vid = getVideoId();
      if (vid !== currentVideoId) {
        currentVideoId = vid;
        recentMatches = [];
        activeSpotlight = null;
        lastSeenByTerm.clear();
        lastCaptionText = "";
        renderTicker("");
        updatePanelState();
        renderSpotlight();
        renderFeed();
      }
    }, 650);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.podhelpEnabled) {
      podhelpEnabled = changes.podhelpEnabled.newValue;
      updatePanelState();
    }
    if (changes.savedTerms) {
      savedTerms = Array.isArray(changes.savedTerms.newValue) ? changes.savedTerms.newValue : [];
      renderSpotlight();
    }
    if (changes.panelMinimized) {
      panelMinimized = changes.panelMinimized.newValue;
      updatePanelState();
    }
  });

  window.addEventListener("yt-navigate-finish", () => {
    currentVideoId = getVideoId();
    updatePanelState();
    checkCaptionsEnabled();
  });

  function init() {
    chrome.storage.local.get(["podhelpEnabled", "savedTerms", "panelMinimized"], (data) => {
      podhelpEnabled = typeof data.podhelpEnabled === "boolean" ? data.podhelpEnabled : true;
      savedTerms = Array.isArray(data.savedTerms) ? data.savedTerms : [];
      panelMinimized = typeof data.panelMinimized === "boolean" ? data.panelMinimized : false;
      currentVideoId = getVideoId();
      createPanel();
      checkCaptionsEnabled();
      startCaptionObserver();
    });
  }

  init();
})();
