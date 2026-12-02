import { useEffect, useRef, useState } from "react";
import { LEVEL_ASKED_KEY, clampLevel, loadCharacters, rememberVisitorLevel } from "./characters-store.js";

const SEEN_KEY = "mmfinder.cookie-notice";

function alreadySeen() {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function needsLevel() {
  try {
    if (loadCharacters(localStorage).characters.length) return false;
    return localStorage.getItem(LEVEL_ASKED_KEY) !== "1";
  } catch {
    return false;
  }
}

function openingStep() {
  if (!alreadySeen()) return "notice";
  if (needsLevel()) return "level";
  return null;
}

function savedLevel() {
  try {
    const story = JSON.parse(localStorage.getItem("mmfinder.story.v1") || "null");
    const n = Number(story?.settings?.characterLevel);
    if (Number.isFinite(n) && n >= 1) return String(clampLevel(n));
  } catch {
    /* a blank visit starts at level 1 */
  }
  return "1";
}

export default function CookieNotice() {
  const [step, setStep] = useState(openingStep);
  const [draft, setDraft] = useState(savedLevel);
  const okRef = useRef(null);
  const levelRef = useRef(null);

  useEffect(() => {
    if (step === "notice") okRef.current?.focus();
    if (step === "level") levelRef.current?.select();
  }, [step]);

  useEffect(() => {
    if (step !== "notice") return undefined;
    function onKey(event) {
      if (event.key === "Escape") finishNotice();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  function finishNotice() {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* private mode can block storage; hiding for this visit is enough */
    }
    setStep(needsLevel() ? "level" : null);
  }

  function saveLevel() {
    const n = clampLevel(draft);
    try {
      rememberVisitorLevel(localStorage, n);
    } catch {
      /* the atlas still uses the number for this visit */
    }
    window.dispatchEvent(new CustomEvent("mmfinder-level", { detail: n }));
    setStep(null);
  }

  if (!step) return null;

  if (step === "level") {
    return (
      <div className="cookie-back">
        <div
          className="cookie-notice"
          role="dialog"
          aria-modal="true"
          aria-labelledby="level-ask-title"
          aria-describedby="level-ask-about"
        >
          <p className="eyebrow">Monsters & Memories</p>
          <h2 id="level-ask-title">What level are you?</h2>
          <p id="level-ask-about">
            Camps and hunts line up to this level. You can change it any time.
          </p>
          <label className="cookie-level">
            <span>Level</span>
            <input
              ref={levelRef}
              type="number"
              min="1"
              max="60"
              inputMode="numeric"
              value={draft}
              aria-label="Your level"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") saveLevel();
              }}
            />
          </label>
          <button type="button" className="cookie-ok" onClick={saveLevel}>
            Use this level
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="cookie-back" onClick={finishNotice}>
      <div
        className="cookie-notice"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cookie-notice-title"
        aria-describedby="cookie-notice-about cookie-notice-privacy"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="eyebrow">Monsters & Memories</p>
        <h2 id="cookie-notice-title">MMFinder</h2>
        <p id="cookie-notice-about">
          A personal atlas for the game. Find zones, hunts, items, spells, and add your own characters.
        </p>
        <p id="cookie-notice-privacy" className="cookie-quiet">
          This site does not use cookies and does not collect information.
        </p>
        <button ref={okRef} type="button" className="cookie-ok" onClick={finishNotice}>
          OK
        </button>
      </div>
    </div>
  );
}
