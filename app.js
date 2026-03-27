const TOTAL_ROUNDS = 5;
const LIGHT_COUNT = 5;
const LIGHT_STEP_MS = 1000;
const LIGHTS_OUT_RANDOM_MIN_MS = 900;
const LIGHTS_OUT_RANDOM_MAX_MS = 2100;
const NEXT_ROUND_DELAY_MS = 1100;
const PASS_THRESHOLD_MS = 600;
const STORAGE_KEY = "lightsout.stats.v1";
const STORAGE_SESSION_LIMIT = 30;
const CONTROL_TARGET_SELECTOR = "button, .modal-card";
const POINTER_SOURCE_PREFIX = "pointer:";

const APP_VIEW = Object.freeze({
  HOME: "home",
  GAME: "game",
  SUMMARY: "summary",
});

const ROUND_STATE = Object.freeze({
  IDLE: "idle",
  WAITING_HOLD: "waiting_hold",
  COUNTDOWN: "countdown",
  WAITING_LIGHTS_OUT: "waiting_lights_out",
  RELEASE: "release",
  RESULT: "result",
});

const LIGHT_MODE = Object.freeze({
  OFF: "off",
  FAIL: "fail",
  SUCCESS: "success",
});

const ATTEMPT_STATUS = Object.freeze({
  OK: "ok",
  FAIL: "fail",
});

const TIMER_TYPE = Object.freeze({
  NEXT_LIGHT: "next_light",
  LIGHTS_OUT: "lights_out",
  NEXT_ROUND: "next_round",
});

const LIGHT_CLASS = Object.freeze({
  ON: "on",
  SUCCESS: "success",
});

const CSS_CLASS = Object.freeze({
  ACTIVE: "active",
  HIDDEN: "hidden",
  GAME_ACTIVE: "game-active",
  OK: "ok",
  FAIL: "fail",
});

const UI_TEXT = Object.freeze({
  PRESS_AND_HOLD: "Press and hold to start",
  HOLD: "Hold...",
  RELEASE: "RELEASE!",
  FAIL_TITLE: "Fail!",
  FAIL_SUBTITLE: "False start",
  SUCCESS_TITLE: "Good reaction",
  SUMMARY_PASSED: "You passed!",
  SUMMARY_RETRY: "Keep practicing",
  NO_VALID_ATTEMPTS: "No valid attempts",
  ROUND_FAIL_LABEL: "FAIL",
});

const homeScreen = document.getElementById("home-screen");
const gameScreen = document.getElementById("game-screen");
const summaryScreen = document.getElementById("summary-screen");

const startButton = document.getElementById("start-button");
const pauseButton = document.getElementById("pause-button");
const holdArea = document.getElementById("hold-area");
const statusText = document.getElementById("status-text");
const roundResult = document.getElementById("round-result");
const roundIndicator = document.getElementById("round-indicator");
const lightNodes = Array.from(document.querySelectorAll(".light"));

const pauseModal = document.getElementById("pause-modal");
const resumeButton = document.getElementById("resume-button");
const restartButton = document.getElementById("restart-button");
const leaveButton = document.getElementById("leave-button");

const summaryTitle = document.getElementById("summary-title");
const summaryMain = document.getElementById("summary-main");
const bestValue = document.getElementById("best-value");
const avgValue = document.getElementById("avg-value");
const failedValue = document.getElementById("failed-value");
const lifetimeBestValue = document.getElementById("lifetime-best-value");
const attemptsList = document.getElementById("attempts-list");
const playAgainButton = document.getElementById("play-again-button");
const backHomeButton = document.getElementById("back-home-button");

let appView = APP_VIEW.HOME;
let roundState = ROUND_STATE.IDLE;
let currentRound = 1;
let litCount = 0;
let lightMode = LIGHT_MODE.OFF;
let reactionStartMs = 0;
let attempts = [];
let sessionStartedAt = null;
let paused = false;

const activeHolds = new Set();

let pendingTimer = null;
let timerToken = 0;

let statsStore = loadStats();

function showScreen(screenName) {
  homeScreen.classList.toggle(CSS_CLASS.ACTIVE, screenName === APP_VIEW.HOME);
  gameScreen.classList.toggle(CSS_CLASS.ACTIVE, screenName === APP_VIEW.GAME);
  summaryScreen.classList.toggle(CSS_CLASS.ACTIVE, screenName === APP_VIEW.SUMMARY);
  document.body.classList.toggle(CSS_CLASS.GAME_ACTIVE, screenName === APP_VIEW.GAME);
  appView = screenName;
}

function formatMs(ms) {
  return `${(ms / 1000).toFixed(3)} s`;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function clearPendingTimer() {
  if (pendingTimer && pendingTimer.timeoutId) {
    clearTimeout(pendingTimer.timeoutId);
  }
  pendingTimer = null;
}

function schedule(type, ms) {
  clearPendingTimer();
  const token = ++timerToken;
  const dueAt = performance.now() + ms;
  const timeoutId = setTimeout(() => {
    if (!pendingTimer || pendingTimer.token !== token || paused) {
      return;
    }
    pendingTimer = null;
    handleTimer(type);
  }, ms);

  pendingTimer = {
    type,
    ms,
    remainingMs: ms,
    dueAt,
    timeoutId,
    token,
    paused: false,
  };
}

function resumeScheduledTimer() {
  if (!pendingTimer || !pendingTimer.paused) {
    return;
  }
  const token = ++timerToken;
  const waitMs = Math.max(0, pendingTimer.remainingMs);
  const type = pendingTimer.type;
  pendingTimer.token = token;
  pendingTimer.paused = false;
  pendingTimer.dueAt = performance.now() + waitMs;
  pendingTimer.timeoutId = setTimeout(() => {
    if (!pendingTimer || pendingTimer.token !== token || paused) {
      return;
    }
    pendingTimer = null;
    handleTimer(type);
  }, waitMs);
}

function pauseScheduledTimer() {
  if (!pendingTimer || pendingTimer.paused) {
    return;
  }
  pendingTimer.remainingMs = Math.max(0, pendingTimer.dueAt - performance.now());
  pendingTimer.paused = true;
  clearTimeout(pendingTimer.timeoutId);
  pendingTimer.timeoutId = null;
}

function renderLights() {
  lightNodes.forEach((node, index) => {
    node.classList.remove(LIGHT_CLASS.ON, LIGHT_MODE.FAIL, LIGHT_CLASS.SUCCESS);

    if (lightMode === LIGHT_MODE.FAIL) {
      node.classList.add(LIGHT_MODE.FAIL);
      return;
    }

    if (lightMode === LIGHT_MODE.SUCCESS) {
      node.classList.add(LIGHT_CLASS.SUCCESS);
      return;
    }

    if (index < litCount) {
      node.classList.add(LIGHT_CLASS.ON);
    }
  });
}

function setRoundStatus(message, resultType = "") {
  statusText.textContent = message;
  roundResult.classList.remove(CSS_CLASS.OK, CSS_CLASS.FAIL);

  if (!resultType) {
    roundResult.textContent = "";
    return;
  }

  if (resultType === ATTEMPT_STATUS.OK) {
    roundResult.classList.add(CSS_CLASS.OK);
  } else if (resultType === ATTEMPT_STATUS.FAIL) {
    roundResult.classList.add(CSS_CLASS.FAIL);
  }
}

function updateRoundIndicator() {
  roundIndicator.textContent = `${currentRound}/${TOTAL_ROUNDS}`;
}

function resetRoundUI() {
  roundState = ROUND_STATE.WAITING_HOLD;
  litCount = 0;
  lightMode = LIGHT_MODE.OFF;
  setRoundStatus(UI_TEXT.PRESS_AND_HOLD);
  renderLights();
}

function startSession() {
  clearPendingTimer();
  activeHolds.clear();
  paused = false;
  pauseModal.classList.add(CSS_CLASS.HIDDEN);

  currentRound = 1;
  attempts = [];
  sessionStartedAt = new Date().toISOString();
  updateRoundIndicator();
  resetRoundUI();
  showScreen(APP_VIEW.GAME);
}

function startCountdown() {
  roundState = ROUND_STATE.COUNTDOWN;
  litCount = 0;
  lightMode = LIGHT_MODE.OFF;
  setRoundStatus(UI_TEXT.HOLD, "");
  renderLights();
  schedule(TIMER_TYPE.NEXT_LIGHT, LIGHT_STEP_MS);
}

function registerFailure() {
  clearPendingTimer();
  roundState = ROUND_STATE.RESULT;
  lightMode = LIGHT_MODE.FAIL;
  litCount = LIGHT_COUNT;
  renderLights();
  setRoundStatus(UI_TEXT.FAIL_TITLE, ATTEMPT_STATUS.FAIL);
  roundResult.textContent = UI_TEXT.FAIL_SUBTITLE;

  attempts.push({
    round: currentRound,
    status: ATTEMPT_STATUS.FAIL,
    reactionMs: null,
  });

  schedule(TIMER_TYPE.NEXT_ROUND, NEXT_ROUND_DELAY_MS);
}

function registerSuccess() {
  clearPendingTimer();
  roundState = ROUND_STATE.RESULT;
  lightMode = LIGHT_MODE.SUCCESS;
  litCount = LIGHT_COUNT;
  renderLights();

  const reactionMs = Math.max(0, Math.round(performance.now() - reactionStartMs));
  setRoundStatus(UI_TEXT.SUCCESS_TITLE, ATTEMPT_STATUS.OK);
  roundResult.textContent = formatMs(reactionMs);

  attempts.push({
    round: currentRound,
    status: ATTEMPT_STATUS.OK,
    reactionMs,
  });

  schedule(TIMER_TYPE.NEXT_ROUND, NEXT_ROUND_DELAY_MS);
}

function nextRoundOrFinish() {
  if (currentRound >= TOTAL_ROUNDS) {
    finishSession();
    return;
  }
  currentRound += 1;
  updateRoundIndicator();
  resetRoundUI();
}

function computeSessionMetrics() {
  const valid = attempts.filter((item) => item.status === ATTEMPT_STATUS.OK);
  const failed = attempts.filter((item) => item.status !== ATTEMPT_STATUS.OK).length;
  const bestMs = valid.length
    ? Math.min(...valid.map((item) => item.reactionMs))
    : null;
  const averageMs = valid.length
    ? Math.round(valid.reduce((sum, item) => sum + item.reactionMs, 0) / valid.length)
    : null;

  return {
    validCount: valid.length,
    failedCount: failed,
    bestMs,
    averageMs,
  };
}

function finishSession() {
  clearPendingTimer();
  activeHolds.clear();
  paused = false;

  const metrics = computeSessionMetrics();
  const passed = metrics.bestMs !== null && metrics.bestMs <= PASS_THRESHOLD_MS;

  const sessionRecord = {
    id:
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: sessionStartedAt,
    finishedAt: new Date().toISOString(),
    rounds: TOTAL_ROUNDS,
    passThresholdMs: PASS_THRESHOLD_MS,
    attempts,
    metrics,
  };

  saveSessionStats(sessionRecord);
  renderSummary(sessionRecord, passed);
  showScreen(APP_VIEW.SUMMARY);
}

function renderSummary(session, passed) {
  const metrics = session.metrics;

  summaryTitle.textContent = passed ? UI_TEXT.SUMMARY_PASSED : UI_TEXT.SUMMARY_RETRY;
  summaryMain.textContent =
    metrics.bestMs !== null ? formatMs(metrics.bestMs) : UI_TEXT.NO_VALID_ATTEMPTS;

  bestValue.textContent = metrics.bestMs !== null ? formatMs(metrics.bestMs) : "-";
  avgValue.textContent = metrics.averageMs !== null ? formatMs(metrics.averageMs) : "-";
  failedValue.textContent = `${metrics.failedCount}/${TOTAL_ROUNDS}`;
  lifetimeBestValue.textContent =
    statsStore.lifetime.bestMs !== null ? formatMs(statsStore.lifetime.bestMs) : "-";

  attemptsList.innerHTML = "";
  session.attempts.forEach((attempt) => {
    const li = document.createElement("li");
    if (attempt.status === ATTEMPT_STATUS.OK) {
      li.textContent = `Round ${attempt.round}: ${formatMs(attempt.reactionMs)}`;
    } else {
      li.textContent = `Round ${attempt.round}: ${UI_TEXT.ROUND_FAIL_LABEL}`;
    }
    attemptsList.appendChild(li);
  });
}

function handleTimer(type) {
  if (appView !== APP_VIEW.GAME || paused) {
    return;
  }

  if (type === TIMER_TYPE.NEXT_LIGHT) {
    if (roundState !== ROUND_STATE.COUNTDOWN) {
      return;
    }

    litCount += 1;
    renderLights();

    if (litCount < LIGHT_COUNT) {
      schedule(TIMER_TYPE.NEXT_LIGHT, LIGHT_STEP_MS);
      return;
    }

    roundState = ROUND_STATE.WAITING_LIGHTS_OUT;
    const delay = randomInt(LIGHTS_OUT_RANDOM_MIN_MS, LIGHTS_OUT_RANDOM_MAX_MS);
    schedule(TIMER_TYPE.LIGHTS_OUT, delay);
    return;
  }

  if (type === TIMER_TYPE.LIGHTS_OUT) {
    if (roundState !== ROUND_STATE.WAITING_LIGHTS_OUT) {
      return;
    }
    roundState = ROUND_STATE.RELEASE;
    litCount = 0;
    lightMode = LIGHT_MODE.OFF;
    reactionStartMs = performance.now();
    setRoundStatus(UI_TEXT.RELEASE, "");
    renderLights();
    return;
  }

  if (type === TIMER_TYPE.NEXT_ROUND) {
    nextRoundOrFinish();
  }
}

function handleHoldStart(sourceId) {
  const previousSize = activeHolds.size;
  activeHolds.add(sourceId);

  if (paused || appView !== APP_VIEW.GAME) {
    return;
  }

  if (previousSize === 0 && roundState === ROUND_STATE.WAITING_HOLD) {
    startCountdown();
  }
}

function handleHoldEnd(sourceId) {
  const hadSource = activeHolds.delete(sourceId);
  if (!hadSource) {
    return;
  }

  if (paused || appView !== APP_VIEW.GAME) {
    return;
  }

  if (activeHolds.size > 0) {
    return;
  }

  if (roundState === ROUND_STATE.COUNTDOWN || roundState === ROUND_STATE.WAITING_LIGHTS_OUT) {
    registerFailure();
    return;
  }

  if (roundState === ROUND_STATE.RELEASE) {
    registerSuccess();
  }
}

function canPauseNow() {
  return (
    appView === APP_VIEW.GAME &&
    !paused &&
    roundState !== ROUND_STATE.RESULT &&
    roundState !== ROUND_STATE.RELEASE
  );
}

function pauseGame() {
  if (!canPauseNow()) {
    return;
  }
  paused = true;
  pauseScheduledTimer();
  pauseModal.classList.remove(CSS_CLASS.HIDDEN);
}

function resumeGame() {
  if (!paused) {
    return;
  }
  paused = false;
  pauseModal.classList.add(CSS_CLASS.HIDDEN);

  if (
    (roundState === ROUND_STATE.COUNTDOWN || roundState === ROUND_STATE.WAITING_LIGHTS_OUT) &&
    activeHolds.size === 0
  ) {
    registerFailure();
    return;
  }

  resumeScheduledTimer();
}

function leaveGameToHome() {
  clearPendingTimer();
  paused = false;
  activeHolds.clear();
  pauseModal.classList.add(CSS_CLASS.HIDDEN);
  showScreen(APP_VIEW.HOME);
}

function loadStats() {
  const fallback = {
    version: 1,
    sessions: [],
    lifetime: {
      sessionsPlayed: 0,
      roundsPlayed: 0,
      validRounds: 0,
      failedRounds: 0,
      bestMs: null,
      lastPlayedAt: null,
    },
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return fallback;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return fallback;
    }
    if (!parsed.lifetime) {
      return fallback;
    }
    return parsed;
  } catch {
    return fallback;
  }
}

function persistStats() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(statsStore));
  } catch {
    // Ignore storage failures (private mode, quota, disabled storage).
  }
}

function saveSessionStats(session) {
  statsStore.sessions.unshift(session);
  statsStore.sessions = statsStore.sessions.slice(0, STORAGE_SESSION_LIMIT);

  statsStore.lifetime.sessionsPlayed += 1;
  statsStore.lifetime.roundsPlayed += session.rounds;
  statsStore.lifetime.validRounds += session.metrics.validCount;
  statsStore.lifetime.failedRounds += session.metrics.failedCount;
  statsStore.lifetime.lastPlayedAt = session.finishedAt;

  if (
    session.metrics.bestMs !== null &&
    (statsStore.lifetime.bestMs === null || session.metrics.bestMs < statsStore.lifetime.bestMs)
  ) {
    statsStore.lifetime.bestMs = session.metrics.bestMs;
  }

  persistStats();
}

startButton.addEventListener("click", startSession);
playAgainButton.addEventListener("click", startSession);
backHomeButton.addEventListener("click", leaveGameToHome);

pauseButton.addEventListener("click", pauseGame);
resumeButton.addEventListener("click", resumeGame);
restartButton.addEventListener("click", () => {
  pauseModal.classList.add(CSS_CLASS.HIDDEN);
  startSession();
});
leaveButton.addEventListener("click", leaveGameToHome);

function isControlTarget(target) {
  return target instanceof Element && Boolean(target.closest(CONTROL_TARGET_SELECTOR));
}

window.addEventListener("contextmenu", (event) => {
  if (appView === APP_VIEW.GAME) {
    event.preventDefault();
  }
});

window.addEventListener("pointerdown", (event) => {
  if (appView !== APP_VIEW.GAME || paused || isControlTarget(event.target)) {
    return;
  }

  if (event.pointerType === "mouse" && event.button !== 0) {
    return;
  }

  event.preventDefault();
  handleHoldStart(`${POINTER_SOURCE_PREFIX}${event.pointerId}`);
});

window.addEventListener("pointerup", (event) => {
  handleHoldEnd(`${POINTER_SOURCE_PREFIX}${event.pointerId}`);
});

window.addEventListener("pointercancel", (event) => {
  handleHoldEnd(`${POINTER_SOURCE_PREFIX}${event.pointerId}`);
});

window.addEventListener("blur", () => {
  activeHolds.clear();
  if (
    !paused &&
    appView === APP_VIEW.GAME &&
    (roundState === ROUND_STATE.COUNTDOWN || roundState === ROUND_STATE.WAITING_LIGHTS_OUT)
  ) {
    registerFailure();
  }
});

showScreen(APP_VIEW.HOME);
